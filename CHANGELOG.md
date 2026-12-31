# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.29.1] - 2026-12-31

### Security
- Creating and listing invite links (`POST` and `GET /api/invites`) now needs an officer role. The app's own screens do not use these endpoints.

### Fixed
- An unused invite link that was not tied to an email could bring a removed member back.
- Accepting the same invite twice at the same moment returned a server error. The second attempt now gets "Already a member of this group".

## [3.29.0] - 2026-12-31

Removing and editing members (from a Grocery Savings Group support chat). Walked through in a browser at desktop and mobile widths on dev.

### Added
- **Remove a member** from the Members page (admins only). Blocked while they have an unpaid loan or fine, credit or kept loan money, and for yourself or the only admin; savings this cycle show a warning. The member is deactivated, their records stay, unused invites for them are cancelled, and a new invite restores the same record. New `GET /api/users/:id/removal-check`.

### Changed
- Admins can edit any member's name. A joined member's email is read-only, and a name already used by another active member is refused.

### Fixed
- A member who had been removed could not be invited back, create their own group, or have an invite link restore them.
- The unique index on `GroupMember` `{clerkUserId, groupId}` never built, because MongoDB rejects `$ne` in a partial index. It now uses `$type: 'string'`. New read-only `scripts/checkGroupMemberIndexes.js` lists the indexes and any duplicates; production had none before the deploy.

## [3.28.0] - 2026-12-31

A start date for new cycles (plan: `docs/plan_cycle_start_date.md`, from a Grocery Savings Group support ticket), a fix for signed-in data kept on shared phones, and the Mongoose 9 upgrade (`docs/plan_security_cleanup.md`, "Mongoose 9 release checks"). After the deploy, `checkDbUser.js` and `auditBankBalance.js --all` passed on production (MongoDB 7.0.41, Node 22.11.0).

### Security
- **Signed-in data is no longer kept in the service worker cache.** Workbox stored every API GET in `api-cache` for 24 hours, keyed by URL and not by user, and nothing cleared it on sign-out. On a shared phone, when the API was down or took over 10 seconds, the next user to sign in was shown the previous user's group, members and role. API responses now always come from the network; with no connection, pages show their normal loading or error state instead of old data. Install and the offline app shell are unchanged.
- The updated service worker deletes the old `api-cache` (and its expiry records) from each device the first time the app is opened online after this release (`public/sw-cleanup.js`).
- Backend: mongoose 8.24.11 to 9.13.7, which brings the mongodb driver from 6.20.0 to 7.9.1. Clears all four production advisories: GHSA-qmhq-mh7j-xr7c (critical, `mongodb+srv://` only), GHSA-77w5-j825-v4qm (high, only with `timeoutMS`), GHSA-c5cf-gf4q-92vj (moderate, OIDC) and GHSA-5cx5-32j5-vrmm (moderate, `__proto__` keys in query options). `pnpm audit --prod` goes from 4 to 0. Needs MongoDB 4.4+ and Node 20.19+ in production: both confirmed before the deploy.

### Added
- **Start date in "Begin New Cycle".** The dialog asks for the new cycle's start date (today by default, never in the future, after the current cycle's start day, and not so old that the new cycle would already have ended) and shows the resulting cycle dates. A reset still archives every open entry into the old cycle, so entries dated on or after the chosen day, including unpaid fines, are listed and the officer must confirm they stay there. `POST /api/cycle/begin-new-cycle` accepts `startDate` and `confirmLaterEntries`; without a start date it behaves as before. New read-only `GET /api/cycle/begin-new-cycle/preview`.

### Changed
- `GroupSettings` pre-save hook no longer takes `next()` (removed in Mongoose 9), and three `findOneAndUpdate` calls use `returnDocument: 'after'` in place of the deprecated `new: true`. No behaviour change.
- Backend tests run Jest under `node --experimental-vm-modules`, because the new driver loads `os` with a dynamic `import()`. Use `pnpm test [file]`, not `npx jest`.

### Fixed
- Entries dated on the day a cycle opened were rejected, because the check compared times instead of Lusaka calendar days.
- The Close button after a successful cycle reset did nothing.
- Fund expenses ignored the date picked in the form and were always recorded as today. The chosen date is now saved on the expense and its Transaction, and must fall within the open cycle, like contributions. Expenses recorded before this fix keep the day they were entered.
- Officer-only pages (Members, Operations, Penalty Review, Thresholds, Users) no longer show an endless spinner when the account request fails. They show a message with a "Try again" button, and a stalled account request now gives up after 30 seconds.

## [3.27.1] - 2026-12-08

### Changed
- **Fines & Penalties is a full report page (`/reports/fines`)** instead of a modal that did not scroll and cut off the Status column. Summary cards (issued, paid, unpaid, voided), filters by member (officers), status and issue date (kept in the URL), a table on desktop and cards on mobile, and Excel/PDF download of the filtered list. Officers keep edit (unpaid only), void and delete; members see their own fines read-only. The Reports card, the Operations action and the mobile quick action all open the page, and the Reports card gained Excel and PDF buttons. Frontend only. Walked through at 1280px and 375px by the coding agent and by William.

## [3.27.0] - 2026-12-04

Kamesha Phase F (plan: `docs/plan_kamesha_phase_f.md`): the Kamesha demo group on the demo environment, built from Uche's workbook, plus an in-app Account page and four display fixes found in the demo walkthrough. The demo data itself lives only in the Atlas demo database; the fixture stays on Drive. The Account page passed a 1280px and 375px walkthrough on dev. The four display fixes passed the frontend tests but were not walked through in a browser before release (the local preview sign-in failed); William walks them through on the demo after this deploy.

### Added
- **Account page (`/account`).** "Account Settings" in the avatar menu now opens Clerk's prebuilt `<UserProfile />` inside the app shell (it used to open the group Settings page, which is still in the sidebar). Users can update their profile and email and, where the Clerk instance has the password attribute enabled, set or change their password. Sections shown are decided by the Clerk instance settings, not by app code.
- **Kamesha demo scripts.** `scripts/extractKameshaWorkbook.js` turns the workbook into a fixture outside the repo, with control totals. `scripts/seedGroupFromFixture.js` seeds a `ZZZ_TEST` or Kamesha group in one transaction (dry run by default; refuses the production URI with no override; an opening-balance gap over K5,000 needs `--accept-gap <exact amount>`; `--wipe` resets the group through `groupScopedModels`). `scripts/compareKameshaDemo.js` compares the seeded group with the sheet (read-only; pass, explained or unexplained per check). Runbook: `docs/runbook_kamesha_demo_run.md`.

### Fixed
- Members page on mobile: a long credit or kept-money badge no longer widens the page; it sits on its own line and the role tag stays visible.
- Loans page on mobile: a long member name wraps, so the expand arrow stays inside the card.
- A member's credit badge is hidden when their net credit is K0.
- Loan schedule rows show "Owed" (the instalment total less what was paid) instead of a running principal, which read "Bal: K0" on an unpaid final instalment, including every one-month and forced loan.
- `auditBankBalance.js` counts a `cycle_reset` opening balance. Existing groups' resets are K0, so their audits do not move.

## [3.26.0] - 2026-12-02

Kamesha Phase E (plan: `docs/plan_kamesha_phase_e.md`). Every rule is behind a group setting and the defaults keep today's behaviour, so existing groups are unchanged. Walked through in a browser at 1280px and 375px on dev.

### Added
- **Time-weighted savings interest** (`policies.savingsInterest = 'time_weighted'`). `interestEarned = amount x rate% x max(0, cycle length - month)`, set on saving create and edit through `utils/savingsInterest.js`. The cycle length is the open Cycle's start and end dates when they read as a whole number of months, otherwise `cycleLengthMonths`. Report-only: it never touches the bank balance or Transactions. `scripts/recomputeSavingsInterest.js --groupId <id> [--apply]` restates a group's open-cycle savings after a mode switch (dry run by default, refuses the production URI without `--allow-production`, writes only `interestEarned`).
- **Loan term by amount.** With `loanTermByAmount` bands set, `createLoan` takes the term from the amount (`utils/loanTerm.js`) unless the officer sends a duration. Forced loans stay 1 month. The Add Loan form prefills the duration as the amount is typed ("From the group's loan term table"); a value the officer typed is never overwritten.
- **Arrears interest** (`policies.arrearsInterest = 'previous_balance'`). A new `arrears_interest` line in the penalty review, for a scheduled loan with an instalment due the month after the meeting. Base = principal + interest due to date - paid + unpaid fines on the loan; add-on = max(0, rate% x base - scheduled interest). Approve, edit or waive like a penalty. Applying adds the add-on to that instalment's `interest`, `total` and `penalties.lateInterest` (a paid instalment becomes unpaid) in the same transaction, and creates no Fine, Transaction or bank movement. The review totals and apply dialog show penalties and interest separately. Checked to the ngwee against the workbook rows for Idah (Aug, Sep, Oct) and Patricia Ngandu (Sep, Oct). No interest after a loan's schedule ends (O-E1).
- Settings page: a Group Rules section with an Edit button that opens the existing Group Rules drawer. The drawer was built in Phase A but nothing opened it.

### Changed
- The missed-instalment penalty base is now the instalment total less `penalties.lateInterest`, so an arrears add-on is not penalised again.
- Editing amount, duration or rate on a loan that has interest added by a penalty review returns 400, because rebuilding the schedule would drop the add-on.

## [3.25.0] - 2026-12-02

Kamesha Phase C (plan: `docs/plan_kamesha_phase_c.md`), plus the December security cleanup (plan: `docs/plan_security_cleanup.md`), which shipped in earlier pushes without its own entry. Phase C was walked through in a browser at desktop and mobile widths before release; on mobile each review line stacks as a card so the decision controls stay visible.

### Security
- The API connects to production Mongo as a least-privilege user (`chama360_app`, `readWrite` on the app database only) instead of root. `scripts/checkDbUser.js` verifies the user, transactions and that the admin database is refused.
- Dependency upgrades (`@clerk/express`, `mongoose`, `express` 5.3, `jspdf` 4.2.1 and others). Removed the dead backend export routes and their PDF libraries (pdfmake, pdfkit, jspdf, jspdf-autotable).
- Security headers through helmet, `x-powered-by` removed, CORS limited to an explicit allowlist (`FRONTEND_URL` plus `CORS_ORIGINS`), 500 responses no longer return internal error details, and the invite JWT is pinned to HS256.
- pnpm hardening: `minimumReleaseAge` and an explicit build-script allowlist in each package's `pnpm-workspace.yaml`.

### Added
- **Penalty review.** For groups with `penaltyRules.enabled`: `/api/penalty-reviews` (meetings, run, list, get, decide a line, apply) and a Penalty review page (Operations > Penalty Review). After a meeting the app proposes a line per late or missed savings, loan instalment, or loan past its schedule; officers approve, edit (amount and reason) or waive (reason) each line, then apply. Applying creates unpaid Fines in one transaction and never touches the bank balance or Transactions. Re-running a draft keeps decisions whose line and amount are unchanged. Applied reviews are frozen (409). Excel and PDF export of the meeting's penalty list.

### Changed
- With `penaltyRules.enabled`, `savingsController` no longer sets `Saving.fine` (the old shortfall fine, which was only a number on the Saving and never a Fine). The review is the only source of savings penalties. Groups without penalty rules are unchanged.

## [3.24.0] - 2026-11-27

Kamesha Phase D (brief: `docs/plan_kamesha_phase_d.md`; design: `docs/plan_kamesha_demo.md` section 2.7).

### Added
- **Loans kept in the bank.** A loan can be recorded with part or all of it kept in the bank (`retainedAmount`). The full loan is booked, the kept part is held as ring-fenced member credit (purpose `retained_loan`, tied to that loan), and the bank moves by the cash part only. Kept money pays that loan's instalments only when the member pays, applied to the earliest instalments first, and is never used for fines. It shows on loan lists, the member drawer, the Dashboard and the member credit report. Kept money can be refunded but a kept deposit cannot be reversed. Reversing a payment returns kept money to the same loan. Deleting a loan reverses its kept deposit and restores only the cash part, and is refused once kept money has been used. A loan's amount cannot be edited while kept money remains. Cycle end names kept money separately.
- **Forced-borrowing threshold.** New `/api/threshold` endpoints (inputs, preview, save draft, issue) and a Thresholds page for groups with `forcedBorrowing = 'threshold'`. The officer types the pot; the app solves the threshold exactly, rounds up to the group's step and shows each member's forced loan, interest and over-lend. Members can be excluded. Excel and PDF export. Issuing creates 1-month forced loans (`forced`, `thresholdId`) in one transaction, refuses a second issue, rechecks that nothing changed since the preview, and protects money kept in the bank: all forced loans, kept parts included, must fit within the free cash (bank balance less kept-in-bank balances). A larger total is an over-lend that an officer must confirm at its exact amount; the confirmation is saved on the threshold and shown in its exports. Cash paid out can never exceed the bank balance. Forced loans can be kept in the bank. Checked against Kamesha's November 2026 figures on dev: K20,100, 15 forced loans, K125,800, over-lend K9.87.
- The repayment modal asks which loan when a member has two or more open loans.

### Changed
- `models/Threshold.js` rewritten as a saved snapshot (one per group and cycle). The old threshold routes in `routes/savings.js` are removed.
- Treasurers no longer see Add Loan or Delete Loan, which the server already refused them. Server roles are unchanged.

### Fixed
- **Add Loan** sent the interest rate and start date under names the server ignored, so a typed rate was dropped. A blank rate now uses the group rate. The start date shows only to admins and treasurers, the roles allowed to backdate.
- Deleting a loan from a closed cycle is refused (400) before any money moves.

## [3.23.0] - 2026-11-26

Groundwork for Kamesha Village Bankers (plans: `docs/plan_kamesha_demo.md`, `docs/plan_payment_write_safety.md`, `docs/plan_member_credit.md`).

### Added
- **Group rule settings** in `GroupSettings`: forced borrowing (threshold rounding step), time-weighted savings interest, arrears interest, loan term by amount, and penalty rules. All are off by default, so no existing group changes. The settings drawer is built but hidden from Settings until the Kamesha phases that use it ship.
- **When the money arrived (`receivedAt`).** Savings, loan repayments and fine payments record the arrival time in Africa/Lusaka time. Each instalment payment keeps its own time. Forms default to now and block an incomplete date or time.
- **Member credit.** An append-only ledger (`MemberCredit`) for overpayments and future savings, with two new transaction types (`member_credit`, `credit_applied`) that the audit scripts count at their signed amount. Credit clears unpaid fines first, then overdue instalments. Reversals give credit back. A new cycle is refused while any member has credit, which must be paid out first. Admins, treasurers and loan officers record, apply, refund and reverse credit. Members see their own credit on the Dashboard. Member credit report with Excel and PDF.
- **Overpayment check.** A loan payment above what is owed is refused until the officer chooses to keep the extra as credit.

### Changed
- Treasurers can record savings. Savings notes are now stored.
- `PUT /loans/repay` (unused) is removed.

### Fixed
- **Payment writes are all-or-nothing.** Savings create and edit, fine payment, payout, loan create (scheduled and revolving) and loan edit each run in one transaction. Savings edits accept only known fields. Reversing a part-paid instalment now works. A loan edit cannot drop a part payment.
- Toasts were not showing (the Toaster was never mounted). Payment modal messages stay on screen.
- `scripts/auditBankBalance.js` counted reversed savings in its savings cross-check, reporting a false K1,400 mismatch on production.
- Backend tests flaked when other local processes listened on 127.0.0.1. Supertest now connects over `::1`.

## [3.22.0] - 2026-11-11

### Changed
- **Reports page rebuilt.** Every report is now a uniform card on `/reports` with View, Excel and PDF buttons inside the card. View opens a full page at `/reports/:key` (table on desktop, one card per member below 768px, cycle picker in the URL). Report data no longer opens in a popup.
- **Loans report shows true balances (Simon Peter's ticket).** One row per loan, revolving and scheduled alike: borrowed, principal paid, principal balance, interest paid to date, interest owed, total outstanding. Revolving loans previously showed the original amount in View and were missing from Excel and PDF. View, Excel and PDF now all read one backend builder (`utils/reportBuilders.js` via `GET /reports/enhanced`). Excel adds a "Payments" sheet listing every interest and principal payment.
- **Savings report** has a per-member summary (deposits, total, interest, fines) and excludes cancelled deposits. **Transactions report** shows readable type labels and can be filtered by type. The always-blank Username column is gone.

### Fixed
- **Historical cycle reports returned every archived record** whatever cycle was chosen. They now return exactly the selected cycle. Report queries also use `req.groupScope`, and a missing scope returns 403.

### Removed
- The "Loan Interest Repaid" download (now the Loans Excel "Payments" sheet) and `ReportSelectionModal`. The old backend export routes stay but nothing calls them (see `docs/PARKING_LOT.md`).

## [3.21.0] - 2026-11-09

### Added
- **Downloadable itemised reports (PDF and Excel).** From a support ticket by Simon Peter (Grocery Savings Group). Each report lists every payment by date, grouped by member, with a subtotal for each member and a grand total at the end. Money cells in Excel are numbers.
  - **Interest Top-Up:** contributions flagged `countsTowardInterestObligation`.
  - **Loan Interest Repaid:** new officer-only endpoint `GET /api/reports/interest-obligation/loan-interest`, with one line per interest payment. Reversed revolving payments are excluded. A test checks it always reconciles with the Interest Obligation report.
  - **Any contribution type:** for example Membership Fee. Liability types also list members who have paid nothing, with Paid / Target / Outstanding.
  - **Where the buttons are:** on the Reports page (Interest Obligation section and each liability section) and on the Contributions page when a type is selected. Officers only.

### Fixed
- **PDF exports:** these called `doc.autoTable`, which jspdf-autotable v5 no longer provides. They now call `autoTable(doc, …)`.
- **Loans, Savings and Transactions Excel exports:** these now save a real `.xlsx` instead of CSV text under an `.xlsx` name. Values with a leading zero, such as phone numbers, stay as text.
- **Backend tests:** `adminBilling.test.js` timed out starting its in-memory replica set during full parallel runs. It now has the same 120 s timeout as the other replica-set suites.

### Ops
- **2026-11-09 outage (about 3 hours, 502 on web and API after the deploy):** Coolify's Traefik proxy had been attached to a stale Docker socket since the 2026-11-01 Docker restart, so it could not route to newly created containers. Fixed by restarting `coolify-proxy`. No data affected; no stuck Lipila payments. After any Docker daemon restart, restart the Coolify proxy.

## [3.20.0] - 2026-10-18

### Added
- **Signup source tracking.** A `?ref=` link (e.g. `/?ref=p-maluba`) is remembered in the browser for 30 days (first touch wins) through Clerk sign-up and onboarding and stored on the new group as `Group.signupRef`; refs are validated (lower-case letters, digits, hyphens, max 40 chars) on both client and server and anything else is dropped. Super-admin-created groups are tagged `admin`; groups with no ref show as `direct`; existing groups are not backfilled. New Telegram alert to the admin chat whenever a group is created through onboarding, naming the group, creator, template, source and trial end date. Super-admin groups list and group detail now show a Source column/field.

## [3.19.0] - 2026-10-13

### Added
- **Automated mobile money subscription renewal (Lipila).** An admin or treasurer on `/upgrade` enters a number, gets a mobile money PIN prompt, approves it, and the group's subscription is activated within seconds. The feature ships dark (`LIPILA_ENABLED` unset). Nexus absorbs the 2.5% Lipila fee; groups pay list price (Starter K200, Standard K300). Webhook is the source of truth (Standard Webhooks signature verification, `express.raw` on the route), polling is the fallback; one idempotent `resolveAttempt()` handles both. A webhook `Successful` is never trusted on its own — the webhook secret is merchant-wide (shared with another app on the same wallet), so before activating anything the handler confirms the collection directly with Lipila using this wallet's own API key; an unconfirmed success is not activated: the webhook answers 503 so Lipila retries it, and the poll/reconcile path can also finish it. Plan-too-small guard: groups > 40 members see "Contact us" instead of Pay. Payment history on `/upgrade` (admin/treasurer only) and a read-only list in Platform Admin. Manual super-admin control (activate/extend/mark-unpaid/trial-expiry edit) unchanged — covered by the existing Jest suite; the manual regression itself is a browser walkthrough still pending (Phase 3 E2E Step 3d), not yet verified live. **Verified:** 265+ backend + 33 frontend tests pass (plus F1's fix-up unit); 11 simulated webhook rows + 9 Jest-only concurrent cases. **Verified live 2026-10-13:** a real K1 sandbox collection activated a group end-to-end via the real webhook path in 16 s (signature verified with the merchant-wide secret; this run predates the confirm-with-provider safeguard), and a real wrong-PIN sandbox attempt was correctly marked failed with no group change.
  - **Runbook — weekly stuck-payment check:** pending attempts (> 15 min) and failed-with-not-found-at-provider rows show that a PIN was entered but the money may still land. Run `docker exec <backend-container> node scripts/listPendingSubscriptionPayments.js` (see CLAUDE.md for container name discovery) to list stuck rows, then `... --reconcile <attemptId>` for each one FIRST — this calls Lipila's check-status (read-only at Lipila) through the normal resolver, which activates the group safely if Lipila confirms success. Only use **Activate / Extend** in Platform Admin by hand if Lipila has no record of the reference at all but the Lipila dashboard shows the money arrived another way — and note that the SubscriptionPayment attempt itself then stays `pending`, which is expected. Never use Activate/Extend for a row `--reconcile` can resolve; doing so would double-extend the group. Refunds are done by hand from the Lipila dashboard.
- **Renewal banner and lapsed-paid wording fix.** `TrialBanner.jsx` now branches on `isPaid` and `paidUntil`: admin/treasurer within 7 days see "Your subscription ends on {date}. Renew now" → `/upgrade`; lapsed-paid admin/treasurer see "Your subscription ended on {date}. Your data is safe and readable, but saving new records is disabled. Renew now" (was wrongly saying "free trial"); members on a lapsed group see "Ask your admin or treasurer" with no button. Never shown to super admins or for `paidUntil` null or year ≥ 2099. `/me` adds `paidUntil` and `planKey`.
- **Upgrade page plan limits and role messaging.** Plan cards are disabled when the group has > the plan's `memberLimit`; groups > 40 members see "Contact us to subscribe" (WhatsApp link) instead of the manual request form. A no-expiry group (`isPaid: true, paidUntil: null`) shows no Pay UI. Non-admin/non-treasurer members see "Ask your group admin or treasurer to renew the subscription" with no Pay button.
- **Payment history on `/upgrade`.** Successful payments, newest first, max 24: date, plan, amount, currency, masked MSISDN, MNO ref, paid-by name.
- **Platform Admin Billing tab payments list.** Every `SubscriptionPayment` attempt, all statuses: date, plan, amount, status, failure reason (raw text, admin only), masked MSISDN, MNO ref, test-amount and mismatch/late/notFound badges, labelled "Paid automatically (Lipila)". Activate/Extend and Mark Unpaid buttons unchanged.
- **Transactional activation for all paths.** Manual `activate` route now wraps `extendGroupSubscription` in a `session.withTransaction()` so concurrent webhook + admin activate can't lose an update.

## [Unreleased] — Corrections

### Added
- **Reverse a wrong Savings entry, Contribution, or Fund Expense.** Triggered by a support ticket: Simon Peter double-recorded a contribution to the App Subscription fund with no way to undo it — `Saving` and `Contribution` had no cancel flag or reverse endpoint at all, and `FundExpense`'s `cancelled`/`cancelledAt`/`cancelReason` fields existed in the schema but nothing ever set them. All three now support a soft-reverse: `PUT /api/savings/:id/reverse`, `PUT /api/contributions/:id/reverse`, `PUT /api/funds/expenses/:id/reverse` (admin/treasurer/loan_officer, reason required). Follows the same shape `paymentController.voidFine` already established — the record is flagged `cancelled`/`cancelledAt`/`cancelledBy`/`cancelReason` rather than deleted, its balance effect is reversed via the same shared helper the original entry used (`updateBankBalance` or `updateFundBalance`, negated), and an offsetting `Transaction` is logged reusing the original type with a negated amount — so `auditBankBalance.js` needed no changes at all. A contribution reverses whichever destination it originally credited, read from its own denormalized `fundId`/`affectsMainBalance` rather than re-resolved live, matching the defensive pattern the rest of the Contributions feature already uses. Reversal is refused once the record is `archived` (cycle closed), so a correction can never reopen a frozen cycle's numbers. UI: a "Reverse" action on Savings, Contributions, and the per-fund ledger, with a required-reason confirm dialog (mirrors the existing Void Fine dialog); a reversed row stays visible with a "Reversed — reason" badge rather than disappearing.
  - **`scripts/auditFunds.js` had the exact trap its own comments warn about for `fund_credit`/`fund_debit`.** It recomputes each fund's balance directly from raw `Contribution`/`FundExpense` documents, not from the `Transaction` ledger — so a correctly-reversed contribution's original amount was still being summed as a credit, reporting a false discrepancy on every reversed fund entry. Found by the live verification below, not by the unit tests (which use freshly-seeded data with no reversed rows to expose it). Fixed by excluding `cancelled: true` records from both the credit and debit sums.
  - **The reverse endpoints sent their HTTP response from inside `session.withTransaction()`'s callback, before the commit had actually landed** — copied from `voidFine`/`reverseInstallmentPayment`, which have the same latent race (not fixed here; out of scope). A client reading the balance immediately after a `200` could see the pre-reversal figure. `recordContribution`/`recordExpense` already avoid this correctly elsewhere in the same codebase (build the result inside the transaction, respond only after `await session.withTransaction()` resolves) — the three new reversal functions now follow that pattern too. Confirmed by reproducing the race against the real dev database (a synchronous re-read after the response showed the stale balance) and confirming three consecutive live runs pass cleanly with no artificial delay after the fix.
  - **Verified two ways.** (1) 7 new Jest cases (`tests/reversalController.test.js`) against `MongoMemoryReplSet`, covering both main-pool and fund-routed contributions, double-reversal rejection, archived-cycle rejection, and role enforcement. (2) A live run against the real Atlas dev database reproducing the ticket exactly — recorded the same App Subscription contribution twice, reversed the duplicate through the real controllers, and confirmed every record (fund balance, bank balance, both `Contribution` docs, the `Transaction` ledger) plus an independent `auditFunds.js`/`auditBankBalance.js` cross-check — then a full UI walkthrough via a throwaway Clerk account: recorded a duplicate K150 App Subscription contribution, reversed it from the Contributions page, and confirmed the fund balance, the ledger, and the "Reversed" badge all updated correctly with no page reload needed.

## [Unreleased] — Infrastructure

### Added
- **Startup replica-set assertion (`utils/assertReplicaSet.js`) + `GET /api/health`.** The standalone-Mongo outage went undetected for a day because nothing in the system ever said so — the flags that prevent it live in a Coolify-generated compose file that a database redeploy can silently regenerate. On boot the API now runs `hello` and checks for `setName`; if absent it logs a banner naming every broken write path and fires a Telegram alert to the operator. `GET /api/health` returns 503 with `transactionsAvailable: false` so monitoring can see it too.
  - **Deliberately does not stop the server.** Reads still work on a standalone, and a degraded app a treasurer can look at beats an app that will not boot. It fails loud, not closed. The check can never take the server down — any error in the check itself is caught and logged.

### Fixed
- **Production MongoDB was a standalone, which silently broke every transactional write path in the app.** Found 2026-09-10 when the Grace import failed with *"Transaction numbers are only allowed on a replica set member or mongos"*. Seven controllers use `session.withTransaction()` — `paymentController`, `contributionController`, `loanController`, `fundController`, `cycleController`, `groupController`, `adminGroupsController` — so since the 2026-09-09 Atlas→Coolify cutover the live group could not record a repayment, a contribution or a loan, could not run a cycle reset, and **no new group could be onboarded at all**. Atlas is always a replica set; the cutover moved production to a standalone and broke all of it at that moment. It went unnoticed for a day because the only live group was mid-migration and not transacting, and because every local test, browser smoke test and import rehearsal runs against Atlas.
  - Fixed by converting the Coolify Mongo to a **single-node replica set**: `mongod --replSet rs0 --bind_ip_all --keyFile /etc/mongo-keyfile`. A replica set with authentication requires a keyFile — `--replSet` alone crash-loops on `security.keyFile is required when authorization is enabled with replica sets`. `rs.initiate()` advertises the container hostname, not `localhost`, so the API container can reach the primary.
  - Verified over the app's own `MONGODB_URI`: a transaction that commits, and one that throws and rolls back.
  - **The hazard was real, and is now closed.** The first fix was a hand edit to Coolify's *generated* `docker-compose.yml`. The very next redeploy regenerated that file and discarded the flags entirely — confirming that any future database redeploy would have silently returned production to a standalone. It is now configured natively in Coolify, so a redeploy **reapplies** it: a **Custom MongoDB Configuration** (`replSetName: rs0`, `authorization: enabled`, `keyFile: /tmp/mongodb/replica.key`, written by Coolify to `mongod.conf` and run as `mongod --config /etc/mongo/mongod.conf`) plus a **volume mount** of `/data/coolify/mongo-keyfiles/chama360` → `/tmp/mongodb`. The keyfile sits in a dedicated directory because Coolify mounts a *directory*, and mounting the compose directory would expose `docker-compose.yml` — which contains the Mongo root password — inside the container.
  - Do **not** add `net: bindIp:` to that config; Coolify supplies binding and setting both makes mongod refuse to start. Two Coolify bugs can silently ignore the custom config and drop back to a standalone — coollabsio/coolify#5456 and #2862 — which is what the startup check exists to catch.
  - Verified after the redeploy: Coolify-generated `mongod.conf` carries the replica-set config, the running command is `mongod --config /etc/mongo/mongod.conf`, a real transaction commits and rolls back over the app's own `MONGODB_URI`, `/api/health` reports `replicaSet: rs0`, and both audits reconcile with the live customer's data intact through the restart.
  - **Verifying the docs beat guessing.** The durable shape — a native volume mount rather than a compose edit or a `/data/configdb` workaround — came from reading Coolify's documentation and community guides, after two rounds of reasoning from memory had already produced one crash-loop.

### Changed
- Two more workbook→app name aliases for the Grace import, both confirmed against the live roster: **"Emmanuel" → "Immanuel Nchimunya"** (spelling variant, same class as Tabitha/Tabita) and **"Saasa" → "Batizani Saasa"** — the latter is not a typo but the one row where the workbook uses a member's *surname* where every other row uses a first name. The import's near-miss suggester now compares against every token of a member's name rather than only leading characters, which is what would have surfaced the surname case immediately.

### Added
- **`scripts/extractGraceWorkbook.js` + `scripts/importGraceCycle.js`** — Session 6 of `docs/plan_db_cutover_and_grace_migration.md`. One-off migration tooling, not production code.
  - **Extraction is separate from import, on purpose.** Reading a spreadsheet and writing to a financial database are different jobs with different failure modes, and the JSON artifact between them is reviewable by a human — including by the treasurer, against the figures he signed off. The extractor asserts all eight signed-off control totals (25 members, K60,675 outstanding, K42 cash, K2,145 membership fees, K288 subscription, and the -33/-36/+111 monthly deltas) and refuses to emit output if any drifts.
  - **The artifact is customer financial data and is never committed** — `.gitignore`d, generated locally, `docker cp`'d into the backend container to run against production, deleted after.
  - **The import drives the real accrual strategy and balance helpers**, not hand-written document writes; re-implementing the arithmetic is the exact risk the import exists to avoid. Order within a month is load-bearing: accrue on the opening balance, then take payments, then disburse new loans — verified against every row of the workbook.
  - **Interest accrues at an effective rate derived from the treasurer's own figures, not a flat 10%.** His book rounds — Patricia's August interest is K512 where 10% of K5,113 is K511.30 — and a flat rate would leave K0.70 outstanding forever, permanently out of step with the group's records. Verified: after import, `interestOutstanding` is K0 on all 13 loans.
  - Refuses to write when the projected end state disagrees with the signed-off totals, when a workbook name matches no member (offering near-miss suggestions), or when a name is ambiguous — this group contains both "Maluba Siakapa" and "Mateba Siakapa", and guessing would post one member's money to another. Requires an empty cycle unless `--reset-first` is passed.
  - **One documented correction to the source workbook, agreed with the treasurer.** Kondwani's August closing-balance cell was blank while his K2,200 fresh loan appeared in `New Loan Requested`, in the column total, and in the cash delta. Chitalu — the identical case in the same month, fresh loan with no prior balance and no interest yet — shows K4,500, and Simon separately confirmed K220 of interest falls due for Kondwani in September, which is 10% of K2,200. Confirmed as an omission; **outstanding at 31 August is K62,875, not K60,675**. Corrections live in a named `CORRECTIONS` block that logs its full reasoning on every run, so a data correction is never silent.
  - **A cross-check now guards the rest:** every member's stated closing balance must equal the balance implied by chaining their own monthly movements. Any divergence beyond the documented corrections aborts the extraction — a new internal inconsistency goes back to the treasurer, not into the database.
  - **Rehearsed end to end against a 25-member clone in Atlas.** Every spot-checked closing balance matched the workbook exactly (Mwiza K5,500, Patricia K10,913, Saasa K5,262, Kondwani K2,200), bank balance K42, subscription fund K288, both audits reconciling. Kondwani's loan carries a single K2,200 disbursement with zero interest outstanding, so the treasurer's end-of-September month-end run will accrue exactly the K220 he expects.

### Fixed
- `Loan.durationMonths` and `Loan.interestRate` are `required` even for revolving lines. The import now sets them as `loanController` does — `interestRate` is not decorative, since Run Month-End Interest reads it for every accrual after the import.
- `Saving.month` is the **cycle** month number (1-based), not a calendar month; the group's savings rules key off "month 1" vs "month > 1".

### Fixed
- **Three defects found by a live UI smoke test of the Phases 2–5 merge**, none of which the 104-test suite or a clean build caught — they were only visible by driving the app in a browser.
  - **The Add Loan form showed "Interest Rate (%)" and "Duration (months)" on revolving groups.** The backend correctly ignored both and produced a proper revolving loan, so nothing was broken — but a treasurer on a `grocery_chilimba` group would fill in a duration that does nothing, on a credit line that by definition has no term. `AddLoanForm.jsx` now reads `GET /group-settings` and hides both fields when `policies.loanAccrual === 'revolving_monthly'`, replacing them with a line stating the real monthly rate from settings and explaining that an amount for a member with an open loan tops it up rather than creating a second one. Detected from the group's **policy**, not from existing loans, because the first loan in a new group has to get this right too. Falls back to showing every field if the settings request fails.
  - **`NewCycleBanner.jsx` was a hardcoded stub reading "Cycle 12 ends soon. Ready to begin Cycle 13?"** — the same sentence for every group, including one created minutes earlier. Now consumes Phase 5's `GET /api/cycle/current`, rendering the real cycle number, the real end date, and the correct next cycle number; it renders nothing when there is no open cycle, and nothing until the end date is within 30 days (or past, in which case it says "ended"). "Begin New Cycle" also lives on the Operations page, so suppressing the nudge costs no access.
  - **`createThrowawayTestUser.js --delete` deleted 6 of 17 group-scoped models**, silently orphaning Loans, Transactions, Savings, Fines, Cycles and more on every run. Observed live: one throwaway group's lifecycle left 3 orphaned records behind. This is the source of the 21 orphans cleaned up on 2026-09-09.

### Changed
- **`scripts/utils/groupScopedModels.js` (new) — the model list is now derived at run time**, by reading the models directory and keeping whatever declares a `groupId` path. `deleteGroups.js`, `cleanupOrphanedRecords.js` and `createThrowawayTestUser.js` all consume it, so a new group-scoped model is covered the moment it exists rather than the next time someone remembers a list. This retires the recurring failure described in `CLAUDE.md` gotcha #10 — a hardcoded list had already rotted twice in this codebase, most recently within a month of being written. Verified: 17 models derived; a throwaway group's full lifecycle now removes all 9 of its attached documents and leaves zero orphans.

### Added
- **`docs/plan_demo_environment.md`** — plan for a permanent, online demo environment, triggered by a prospective client wanting a multi-device walkthrough. Two new Coolify resources (`demo.` / `api-demo.chama360.nxhub.online`) deploying from `main` with auto-deploy **off**, pointed at Atlas and a **separate Clerk application**. Vercel was considered and rejected: the backend is a stateful Express app with a Mongo connection pool, serverless cold starts churn Atlas connections, and it would still need a backend host anyway. No application code changes are required — `server.js` already uses `cors({ origin: true })`.
  - **A demo-only username/password auth path was considered and rejected.** Clerk is present at 16 `getAuth()` call sites across 20 backend files and in 35 frontend files, so a parallel path is a fork of the auth layer rather than a flag; a demo login gated by an env var is one mis-set Coolify variable from unauthenticated access to real member financial data (same shape as gotcha #9); and a demo that authenticates differently is not demoing the product. **Clerk supports username/password as a configurable sign-in strategy** — a separate demo Clerk application configured that way gives the same simplicity with no code fork.
  - Also specified: three permanent role accounts rather than per-demo churn, a `--set-password` flag for `createThrowawayTestUser.js`, the outstanding `--delete` fix, and a new `scripts/seedDemoGroup.js` for wipeable fictional data. Existing `ZZZ_TEST Demo Grocery Group` and `Test group 1` are explicitly unsuitable for demos — both carry negative bank balances.

### Changed
- **Production database migrated from MongoDB Atlas to a self-hosted Coolify Mongo instance.** Session 1 of `docs/plan_db_cutover_and_grace_migration.md`. No application code changed. New dedicated Mongo service stood up on the Hetzner box — a separate instance from NdalamaHub's, deliberately, to avoid sharing one root credential across two apps' data. Full `mongodump`/`mongorestore` migration; verified via `scripts/auditBankBalance.js --all` matching every group's numbers exactly against a pre-cutover baseline, including William's Group's known ~K18,177 dev/demo drift (unchanged). Scheduled backups configured (daily, Cloudflare R2 via Coolify's S3 backup feature) and a real restore into a scratch database was tested and confirmed working before closing out the session. Atlas now serves as the dev/staging database going forward. Production audit/maintenance scripts must now run via `docker exec` into the backend container, since the new database is private to the Coolify Docker network — see `CLAUDE.md`.

### Fixed
- **`middleware/resolveGroup.js` left super admins without a group membership completely unscoped — every group-scoped query returned the entire collection.** The super-admin branch called `next()` with `req.groupId` and `req.groupScope` undefined when the authenticated super admin had no `GroupMember` record. Controllers query with `find({ ...req.groupScope, ... })`; spreading `undefined` yields `{}`, and Mongoose drops undefined keys from a query — so Members, Savings, Loans and the dashboard all read across every group in the database. **Worse than a read leak:** `cycleController.resetForNewCycle` runs `deleteMany({ groupId, archived: { $ne: true } })` on `Loan`, `Saving` and `Fine`, which with an undefined `groupId` would have deleted every non-archived record in the database — with a live "Begin New Cycle" button on the dashboard and one paying customer's group the only data present.
  - **Dormant for months.** The branch had always been there; it fired for the first time on 2026-09-09 when the super admin's own group was hard-deleted during the production cleanup, removing their `GroupMember` record.
  - **Fix:** that branch now fails closed with the same `403 NO_GROUP` any other groupless user receives, and additionally filters `deletedAt: null` and checks the resolved group is not deleted — both of which the normal path already did and this branch skipped. Safe because no route in `routes/admin.js` mounts `resolveGroup`; the Platform Admin panel authenticates via `requireSuperAdmin` and is unaffected. The only loss is the user-facing support route for a groupless super admin, who reaches support through the admin inbox.
  - 64/64 backend tests pass unchanged. Verified live in production after redeploy: the "My Group" area correctly refuses for a super admin with no group.
- **A `GroupMember.clerkUserId` can point at a Clerk user that no longer exists, and nothing detects it.** William's Group's own admin record referenced a Clerk ID that returned 404 from Clerk's Backend API — dead, likely left over from before the Development/Production Clerk split. `resolveGroup.js` only checks whether *some* `GroupMember` matches the signed-in `clerkUserId`, so the symptom wasn't an error — it was landing in the wrong group every time, surviving sign-out, incognito, and a different auth method, because the bug was in the stored data, not the session. Diagnosed by querying Clerk's own API directly (`GET /v1/users?email_address=`, `GET /v1/users/<id>`) rather than continuing to iterate on browser workarounds. Fixed directly in the database: repointed the record to the live Clerk ID, deactivated a conflicting throwaway membership it collided with. No code change — see `CLAUDE.md` Known History #11 for the general diagnostic technique.
- **`scripts/deleteGroups.js` cleared 10 collections; 16 models carry a `groupId`.** Missing: `SocialFundBalance`, `SocialFundExpense`, `ContributionType`, `Contribution`, `SupportRequest`, `AdminAuditLog`. The script predates the Contributions feature (2026-05-28) and was never updated, so any run left six collections' worth of unreachable rows behind. Now covers every `groupId`-bearing model, targets by `_id` rather than slug, dry-runs by default with an explicit `--apply`, prints the resolved database host, and refuses to `--apply` against an Atlas (`mongodb+srv`) URI — Atlas is now the dev database and deliberately keeps the groups production must not have. **Note for whoever merges Phase 5:** the `Cycle` model adds a 17th `groupId`-bearing model and must be added to the list.

### Added
- **`scripts/cleanupOrphanedRecords.js`** — deletes records whose `groupId` points at no existing `Group` document, or is missing entirely. These are invisible in normal use precisely because every query is group-scoped and an orphan belongs to no group; they surfaced only because of the `resolveGroup` defect above. 21 were found and removed from both databases: 8 `Transaction`, 4 `ContributionType`, 3 `Contribution`, 2 `Loans`, 2 `SocialFundBalance`, 1 `Savings`, 1 `SupportRequest`. Most were leftovers from throwaway test groups; one was a pre-multi-tenancy loan (K18,177) with no `groupId` at all, predating `migrateAddGroupId.js`. Orphans are computed at run time rather than hardcoded, so the script stays correct as models are added; dry-run by default, prints the resolved host, and refuses to delete more than 100 records without `--force` on the grounds that a sudden spike means the `Group` collection is wrong, not that there are genuinely that many orphans.
  - **Known follow-up:** `scripts/createThrowawayTestUser.js --delete` has the same incompleteness — it removes the `Group` but not everything attached to it, and is where most of those 21 originated. Fix before any work that leans on throwaway groups for verification, or the orphans simply refill.

### Changed
- **Production pruned to a single group.** The cutover's deliberate full copy carried all 7 group documents across when only the live customer's belongs in production. The three still-active dev groups were soft-deleted via the Platform Admin Danger Zone (which restored the release gate immediately — `auditBankBalance.js --all` only audits `deletedAt: null` groups), then all six were hard-deleted once `deleteGroups.js` was fixed. Production now holds 1 group; `auditBankBalance.js --all` reports no orphaned `BankBalance` warnings, reconciles clean, and exits 0 — the first fully clean audit run against production. The live group's figures were verified unchanged against the pre-cutover baseline at every step: K-3050 recorded, 11 transactions, 8 savings/K5600, 2 loans/K9000, 1 payment/K350.
- **Atlas pruned to dev/demo data only, completing the dev/prod split.** `scripts/utils/productionGuard.js` added — composable primitives (`isAtlasUri`/`isProductionUri`/`maskUri`), not a blanket enforced rule; each script builds its own database-specific check from them (`deleteGroups.js` refuses Atlas, the new `removeGraceCopyFromAtlas.js` refuses anything that isn't Atlas). `.env.example` added for both packages, which required fixing `.gitignore`'s blanket `.env.*` pattern — it was silently excluding `.env.example` too. William's Group cycle-reset via the app's own "Begin New Cycle" clears its long-standing ~K18,177 dev/demo drift (now K0/K0); Grace's inert Atlas copy removed. Atlas now holds exactly the 6 dev groups the migration plan's inventory specifies, all reconciling cleanly, zero orphans.

## [3.26.0] - 2026-12-02

### Added
- **`scripts/recordBackdatedContribution.js`** — posts one contribution for a member at a past date, inside a transaction, with the same `Contribution` + `Transaction` + balance shape the app and `importGraceCycle.js` produce. Dry-run by default, `--apply` to write, `--create-type` to create a plain main-pool type (no target, not counted toward the interest quota) when the named one is missing. Exists because a treasurer's own book will have entries the app never saw at every onboarding, and a super admin cannot record them through the UI (`resolveGroup` fails closed).
  - **First use, 2026-09-11 (production):** Simon reviewed Grace's migrated numbers and confirmed everything except the bank balance — K42 in the app, K111 on his sheet. The month-by-month breakdown matched his workbook's `Total Balance` row to the kwacha (−33 / −36 / +111); the K69 gap was June and July closing negative. Simon's answer: he had covered both shortfalls from his own pocket, which the workbook never recorded. Two entries against Simon Peter under a new **"Treasurer Top-Up"** type (K33 dated 30 Jun, K36 dated 31 Jul) — deliberately not "Admin Fee", which carries the K250 membership target and would have shown him K69 over-paid. Bank balance now K111, both audits clean.

## [3.18.2] - 2026-09-11

### Fixed
- **The Record Contribution form could only route money to "main" or "social fund" — every other pot was unreachable from the UI.** `AddContributionForm.jsx` still carried the pre-named-funds two-way toggle and posted the deprecated `affectsMainBalance` boolean. With the App Subscription Fund now live for Grace's group, a treasurer selecting the "App Subscription" type saw a toggle labelled *"Goes to social fund"*, and flipping it to *"main"* would have sent subscription money into the lending pool — the one place it must never go. Replaced with a fund `Select` (main lending pool + every active fund, per `UI_SPEC.md` §6.8) that posts `fundId` explicitly. It defaults to the type's own fund; a legacy type that has only `affectsMainBalance: false` defaults to the social fund, mirroring the backend's fallback, so nothing un-migrated changes destination.
- **`Contributions.jsx` labelled every non-main contribution "SOCIAL FUND".** The routing badge now shows the recorded `fundName` snapshot (falling back to "Social Fund" for rows that predate named funds, which is the only pot that existed then). Per-pot cards on the Funds tab now show that pot's own spent figure, the summary card says how many pots there are, and the `app_subscription` expense category has a display label.
- **`OperationsPage.jsx` card and both expense drawers still said "Record Social Fund Expense"** and described welfare disbursements — the same card Simon would use to pay the Chama360 bill from the subscription pot. Now "Record Fund Expense", described generically; the form underneath already had the "Pay from" selector. Settings' contribution-types blurb likewise no longer names the social fund as the only alternative to the main account.

### Verified
- Live in a browser against a throwaway two-pot group on the dev database: adding an "App Subscription" type auto-activated the fund; the contribution form's destination defaulted to the App Subscription Fund and to the Social Fund when the type changed; K12 and K50 landed in the right pots with the badges naming each; a K10 `app_subscription` expense from the Operations-style drawer left that pot at K2 while the Social Fund stayed at K50 and the main pool at K0. `auditFunds.js` and `auditBankBalance.js` both reconciled; the throwaway group deleted cleanly with no orphans.

## [3.18.1] - 2026-09-10

### Fixed
- **A cycle reset would have destroyed the app subscription pot.** Session 5 changed `resetForNewCycle` from zeroing the single `SocialFundBalance` to `GroupFund.updateMany({ groupId }, { balance: 0 })` — correct for a welfare pot, wrong for subscription money, which members contribute in one month to pay the *following* month's Chama360 bill and which therefore spans cycles by design. Grace's cycle ends in November; the reset would have silently wiped whatever they had collected toward the next payment. New `GroupFund.resetsOnCycle` (default true, **false** for `app_subscription`); the reset now skips non-resetting funds. `scripts/backfillGroupFunds.js` **repairs** existing funds created before the flag existed, which took the schema default. Verified live: a cycle reset zeroed a K50 social fund and left a K288 subscription fund untouched.
  - `scripts/auditFunds.js` matches: a fund that resets is audited against the current cycle (`archived: { $ne: true }`), a fund that persists is audited against **lifetime** credits and debits. Scoping a persisting fund to the current cycle would report a false K288 discrepancy the moment a cycle turned over. Persisting funds are marked `[persists]` in the output.
- **`beginNewCycle` failed outright for any group missing a whole data category.** `generateBackupReports` called `json2csv`'s `Parser` with no `fields` option, which throws `Data should not be empty…` on an empty array. **This was not an edge case: the `grocery_chilimba` template sets `features.fines: false`, so those groups never have a single fine and could never close a cycle at all** — it would have hit Grace's group at their November cycle end with a 500. Pre-existing, unrelated to named funds, found by driving the reset in a browser. Explicit field lists are now passed for all four reports, so an empty one is a header row rather than a crash.
- **The Contributions page put a social-fund-only balance above a ledger of every fund's expenses.** With one pot it reconciled; the import creates a second (the K288), at which point Simon would have seen a "Social Fund Balance" of K0 directly above K288 of subscription activity, with a pooled running balance matching neither. The Funds tab now renders one card per active pot, each with its own balance and its own ledger and running balance; the summary card totals all pots; "+ Expense" on a fund preselects that fund in the form.

## [3.18.0] - 2026-09-10

### Added
- **Named funds — a group can now hold any number of pots alongside the main lending pool.** Session 5 of `docs/plan_db_cutover_and_grace_migration.md`; design in that plan's section 7. Replaces `ContributionType.affectsMainBalance`, a boolean that could only ever express two destinations, which stopped being enough the moment Grace's group started collecting K12/member to pay their own Chama360 bill.
  - **`models/GroupFund.js`** — `{ groupId, key, name, balance, active, isDefault }`, unique on `{ groupId, key }`. **`BankBalance` is deliberately not modelled here**: folding the main lending pool into a generic fund abstraction would rewrite the most load-bearing arithmetic in the app to solve a side-pot problem. The main pool is addressed by the *absence* of a fund (`fundId: null`), not by a fund row.
  - **`ContributionType.fundId`** — null routes the credit to `BankBalance`, an ObjectId routes it to that fund. `affectsMainBalance` is still written for one release, derived as `!fundId`, so historical reads and un-migrated callers keep working.
  - **`Contribution.fundId` + `fundName`** — resolved destination snapshotted at record time, the same defensive denormalisation as `typeName`, so a renamed or deactivated fund never rewrites history.
  - **`SocialFundExpense` → `FundExpense`**, gaining `fundId` and an `app_subscription` category. **Deliberately bound to the existing `socialfundexpenses` collection** — the rename is a naming fix, not a data migration, and rewriting a collection of real financial records to change a word is a poor trade.
  - **New `fund_credit` / `fund_debit` transaction types**, both `balanceEffect = 0` in `auditBankBalance.js` for the same reason as the legacy social-fund pair — the money never enters the lending pool. **Existing `social_fund_credit` / `social_fund_debit` rows are never rewritten.**
  - **`controllers/fundController.js`** + `GET/PUT /api/funds`, `GET/POST /api/funds/expenses`. `socialFundController` is now a thin shim delegating to it, so there is exactly one balance per pot rather than two models disagreeing about the same money. `SocialFundBalance` is no longer read or written by application code — left in the database as the pre-migration record (same discipline as `SupportRequest.resolutionNote`).
  - **The App Subscription Fund is seeded for every group, on every template, inactive.** Paying for Chama360 is a platform fact rather than a group-model variation, so it does not belong in the template layer — but a group that doesn't collect for it separately should never see an empty pot. Pointing a contribution type at a fund **auto-activates** it, which is the moment the group actually starts using it and removes the need for a separate activation screen.
  - **Frontend:** the dashboard renders one card per active fund instead of a hardcoded "Social Fund" card — the fund's own `name` is the label, so the unwired `vocabulary` block Phase 1 added is not needed for this. Contribution types gained a fund selector (via `components/ui/Select.jsx` per `UI_SPEC.md` §6.8, never a raw `<select>`), and the expense form gained a "Pay from" selector when a group has more than one fund.
  - **`scripts/backfillGroupFunds.js`** — idempotent, dry-run by default: creates both funds per group, carries the balance across from `SocialFundBalance`, points pot-bound contribution types at the social fund, and stamps historical contributions and expenses with their fund.

### Fixed
- **`auditSocialFund.js` carried the same multi-tenancy defect `auditBankBalance.js` was fixed for in August and was never fixed alongside it.** It called `SocialFundBalance.findOne()` with no `groupId` — an arbitrary document — and summed social-fund transactions pooled across every group. Its output was meaningless on a multi-group database. Replaced by **`scripts/auditFunds.js`**, which is per-group and per-fund, recomputes each balance from the contributions credited and expenses debited to it, and exits non-zero above K1 drift so it can gate a release.
- **A legacy `ContributionType` with `affectsMainBalance: false` and no `fundId` would have routed to the main lending pool.** Caught by the existing test suite during this work. On un-backfilled production data that is silent money misrouting, so destination resolution now falls back to the group's social fund whenever a type carries the deprecated boolean without a fund.
- `createThrowawayTestUser.js` now seeds funds exactly as `createGroup` does, so a throwaway group is a faithful stand-in during verification.

## [3.17.0] - 2026-08-12

### Added
- **Configurable Group Rules, Phase 5: `Cycle` model and per-cycle settings snapshot.** Shipped on the feature branch 2026-08-12 but never given a changelog entry; recorded here when the branch was merged to `main` on 2026-09-10.
  - New `models/Cycle.js` — `groupId`, `cycleNumber`, `startDate`, `endDate`, `status` (`open`/`closed`), `closedAt`, and `settingsSnapshot`. Additive: the existing `archived`-flag convention on Loans/Savings/Fines/Contributions is untouched, so nothing about how past cycles are read changes.
  - **`settingsSnapshot` is why this exists.** Group configuration is per-cycle, not per-group (Grace's contribution moved K600 → K700 between cycles). Snapshotting settings at cycle open means a closed cycle's arithmetic can always be re-derived against the rules that were actually in force, rather than whatever Settings says today.
  - Two indexes: `{ groupId, cycleNumber }` unique, plus a partial index making two simultaneously-open cycles for one group impossible even under a race.
  - New `utils/cycleHelpers.js` — `buildSettingsSnapshot`, `computeCycleEndDate`, `openCycle`, `getOpenCycle`, and `resolveEntryDate`, which is what lets loans, savings and contributions be dated into the open cycle rather than always "now". 78 lines of tests in `tests/cycleHelpers.test.js`.
  - **`beginNewCycle` is now session-wrapped.** It previously was not atomic — a partial failure left a group half-archived with no rollback. It also now archives and resets `Contribution` and `SocialFundExpense` records, which the prior implementation missed entirely.
  - `contributionController`, `savingsController`, `loanController` and `transactionController` all now resolve their entry date through the open cycle.
  - **Note for anyone writing group-deletion or orphan-sweep tooling:** `Cycle` is a 17th `groupId`-bearing model. `scripts/deleteGroups.js` and `scripts/cleanupOrphanedRecords.js` were both updated to cover it as part of this merge.

## [3.16.0] - 2026-08-12

### Added
- **Configurable Group Rules, Phase 4: membership fee as a liability.** No new model — `docs/plan_configurable_group_rules.md` Phase 4 turns any `ContributionType` into a per-member liability with a running balance, exactly as scoped ("small extensions to a schema that already exists").
  - `ContributionType.targetAmountPerMember` (new field, default 0). When `> 0`, that type is a liability — e.g. Grace's group's K250 membership fee, payable in instalments (Chitalu: 50+50+50+60+40). No auto-seeded type this time; a treasurer sets a target on any existing type (including the default "Admin Fee") or a new one via Settings.
  - `GroupSettings.cycleSettlementDeadlineDays` (new field, default 3) — stored per the plan's §7 answer, shared by loans and liability types. **Not yet enforced anywhere**: there's no real cycle end date until Phase 5's `Cycle` model ships (confirmed by inspecting `NewCycleBanner.jsx`, currently a static "Cycle 12 ends soon" stub with no live date behind it). Recorded now so Phase 5 has a value to consume rather than needing its own migration.
  - New `controllers/contributionLiabilityController.js` — for every liability-configured type, **paid** = Σ(that type's contributions per member, not archived), **outstanding** = `max(0, target − paid)` (floors at zero, no negative "credit" for overpaying). `GET /api/reports/contribution-liability` (officers, all members, one table per type) and `GET /api/reports/contribution-liability/me` (any role, self only).
  - `Reports.jsx` — one liability table per configured type. `Dashboard.jsx` — new `ContributionLiabilityCard.jsx` shows the signed-in member their own paid/target/outstanding for every applicable type. Both invisible when no type has a target set (every existing group, unchanged).
  - `ContributionTypesManager.jsx` (Settings) — "Target per member" field on the create form, plus an inline editable "Target K—" badge on every existing type (click to set/change), alongside the existing routing/quota badges.
  - 5 new backend tests (`tests/contributionLiabilityController.test.js`) locking down the paid/outstanding arithmetic, including the exact Chitalu instalment sequence from the workbook (50+50+50+60+40=250) and the overpayment floor.
  - Verified live end-to-end with a throwaway group: set Admin Fee's target to K250 via the Settings UI, recorded a K150 contribution, confirmed the Reports table, the member's Dashboard card, and the Settings badge all read K150 paid / K100 outstanding consistently — balance audit clean.
  - Not yet built: cycle model + settlement-deadline enforcement (Phase 5) — `cycleSettlementDeadlineDays` is stored but has no consumer yet.
  - Architecture notes: `CLAUDE.md` § "Configurable Group Rules (Phase 4)".

## [3.15.0] - 2026-08-12

### Added
- **Configurable Group Rules, Phase 3: interest quota tracking.** The mandatory interest-quota mechanic confirmed across three groups (Grocery Champions, Grace Kalele's, William's own) — `docs/plan_configurable_group_rules.md` Phase 3. Target is stored (`GroupSettings.interestObligationAmount`, already added in Phase 1); everything else is derived so it can never drift from the underlying records.
  - `ContributionType.countsTowardInterestObligation` (new field) marks a type as counting toward the quota — e.g. "Interest Top-Up", the workbook's `Added Interest` column for a member who services their quota in cash instead of through loan interest. `Contribution` denormalizes the flag at record time (same defensive pattern as `typeName`/`affectsMainBalance`), so a later toggle on the type never restates a historical report.
  - `groupController.createGroup` seeds an "Interest Top-Up" contribution type automatically whenever the resolved template's `policies.interestObligation === 'per_member_quota'` — currently `grocery_chilimba`. `scripts/seedContributionDefaults.js` backfills it for any existing group whose settings already carry that policy (checked per-group, not run against production yet).
  - New `controllers/interestObligationController.js` — **credited** = Σ(loan interest actually paid, across both accrual families: revolving loans sum `interest_payment` ledger entries, scheduled loans credit a paid or interest-covered-partial installment's interest portion) + Σ(contributions of a `countsTowardInterestObligation` type). **Shortfall** = `max(0, target − credited)` — a minimum, never negative (no credit-back for over-delivering, confirmed by Simon Peter). `GET /api/reports/interest-obligation` (admin/treasurer/loan_officer, all members) and `GET /api/reports/interest-obligation/me` (any role, self only).
  - `Reports.jsx` — new "Interest Obligation" table (target, credited, shortfall per member), rendered only when the group has a quota configured (`target > 0`) — invisible to every existing village_bank group. `Dashboard.jsx` — new `InterestObligationCard.jsx` shows the signed-in member their own progress, same visibility rule. `ContributionTypesManager.jsx` gained a "counts toward quota" checkbox when creating a type, and a badge on existing types that have it set.
  - 12 new backend tests (`tests/interestObligationController.test.js`) covering the credited-derivation logic for both accrual families plus the shortfall arithmetic (met exactly, mixed sources, over-delivery floors at zero, untouched member owes the full target); a 12th `contributionController.test.js` case exercises the real `createGroup` seeding path end-to-end for a `grocery_chilimba` group.
  - Verified live end-to-end with a throwaway `grocery_chilimba` group: set a K1,050 quota, recorded a K450 Interest Top-Up contribution, confirmed the Reports table, the member's Dashboard card, and the Settings contribution-types badge all read K450 credited / K600 shortfall consistently — and a hand-reconciled balance audit matched the recorded `BankBalance` exactly.
  - **Bug caught before it shipped:** the new `GET /api/reports/interest-obligation` route initially called `requireRole('admin', 'treasurer', 'loan_officer')` — that middleware takes a single role or an array, not variadic args, so only `'admin'` would have been enforced (treasurer/loan_officer would have 403'd). Fixed to `requireRole(['admin', 'treasurer', 'loan_officer'])` before merge; caught by re-reading the middleware signature, not by a failing test.
  - Not yet built (tracked in the plan): membership fee liability (Phase 4), cycle model + settings snapshot (Phase 5). "Credited in cycle" currently means "not archived" — the same convention the rest of the app already uses for cycle-scoped aggregates, since there's no real `Cycle` model yet.
  - Architecture notes: `CLAUDE.md` § "Configurable Group Rules (Phase 3)".

## [3.14.0] - 2026-08-12

### Added
- **Configurable Group Rules, Phase 2: revolving monthly loan accrual.** Grace Kalele's group has no term, no installment schedule, and no fixed repayment order — `docs/plan_configurable_group_rules.md` Phase 2. Scheduled loans (William's, Champions eventually) are entirely unaffected; this only activates for `policies.loanAccrual === 'revolving_monthly'` (currently the `grocery_chilimba` template).
  - `Loan` gained `accrualMode` (`'scheduled' | 'revolving'`), `principalBalance`, `interestOutstanding`, and an `entries[]` ledger (disbursement, accrual, capitalisation, interest_payment, principal_payment) — all optional, never populated for scheduled loans.
  - New `utils/strategies/loanAccrual/revolvingMonthly.js`: `onDisburse` creates a loan or tops up an existing open one into a single running balance (the workbook's "New Loan total" column); `accrue` charges one period's interest on the outstanding principal with **no cash movement** (no Transaction, no BankBalance change — accrual is a balance restatement only); `applyPayment` takes an explicit member-directed `{ toInterest, toPrincipal }` split rather than a fixed waterfall (confirmed by Simon Peter: interest-only, principal-only, or any stated split are all real, observed behaviour) and rejects overpayment beyond the loan's outstanding balance rather than absorbing it; `outstanding` is the single balance source (`principalBalance + interestOutstanding`).
  - **Capitalisation** (`policies.arrears === 'capitalise'`): unpaid interest folds into principal at the next accrual, before that period's new interest is charged on the larger balance — confirmed real by Simon, not a synthetic edge case.
  - **New treasurer/admin operation, "Run Month-End Interest"** (`GET /api/loans/accrue-month-end/preview`, `POST /api/loans/accrue-month-end`): accrues every open revolving loan for a period inside one MongoDB session, idempotent per `periodLabel` (re-running a month is a no-op for loans already accrued that period). The confirmation screen (`Loans.jsx`, UI_SPEC.md §6.18 pattern) lists every loan's charge and any capitalisation before the treasurer commits — this moves every member's balance at once, so it is never a single-tap action.
  - `loanController.createLoan` branches on the resolved accrual family: revolving groups top up a member's existing open loan instead of opening a second one, and skip the `savings_multiple` limit check entirely when `policies.loanLimit === 'none'` (grocery_chilimba's current setting — the `projected_cycle_contribution` cap from plan §2.6 is a separate, later strategy, not part of this phase).
  - `paymentController.repayment` branches on `loan.accrualMode`: revolving loans accept an optional `allocation: { toInterest, toPrincipal }` in the request body, defaulting to interest-first when omitted, and reject a payment that exceeds the loan's outstanding balance or an allocation that doesn't sum to the payment amount.
  - `loanController.deleteLoan` and `updateLoan` both gained a revolving-aware path: a revolving loan can only be deleted while still exactly as disbursed (any top-up, payment, or accrual blocks it, same rule as the scheduled path, checked via `entries[]` since there are no `installments[]` to inspect); `updateLoan` on a revolving loan only allows editing notes — amount/duration are meaningless without a schedule, and top-ups go through `createLoan` instead.
  - `Loans.jsx` renders a running ledger (principal, interest owed, dated entries) instead of an installment schedule for revolving loans, and hides the "Duration" line. `EditLoanForm.jsx` shows a notes-only form for revolving loans. `ManagePaymentModal.jsx`'s Loan Payment tab looks up the member's active loan and, when it's revolving, shows an optional "Allocate to interest" field with the current outstanding split displayed — left blank, the payment applies interest-first automatically.
  - `tests/strategies/revolvingMonthly.test.js` (14 cases) — golden-file cases reconstructed from Grace's workbook (Mwiza: Feb top-up 3,500+1,400→4,900, March/April accrual+interest-only payment leaving principal unmoved, July accrual+principal payment), first-class capitalisation cases, and member-directed allocation cases (interest-only, principal-only, split) chosen specifically so a fixed interest-first waterfall would fail two of the three.
  - Gate: all 78 backend tests pass (64 pre-existing + 14 new), unchanged; `pnpm build` clean on the frontend. `scripts/auditBankBalance.js` run against the shared Atlas database shows the same pre-existing K350 discrepancy present on `main` before this change (confirmed via `git stash`) — not introduced by this phase, and no revolving loan exists yet in that data to have caused it.
  - Not yet built (tracked in the plan, later phases): the `projected_cycle_contribution` loan-limit cap (§2.6), interest quota tracking (Phase 3), membership fee liability (Phase 4).
  - Architecture notes: `CLAUDE.md` § "Configurable Group Rules (Phase 2)".

## [3.13.2] - 2026-08-12

### Fixed
- **`scripts/auditBankBalance.js` had zero `groupId` scoping — every query ran across all groups in the database.** The app has been multi-tenant for some time; this script wasn't updated to match. It read a single `BankBalance` document via `findOne()` (whichever one Mongo happened to return first) and compared it against `Transaction` sums aggregated across *every* group, producing a "discrepancy" that was really just an artefact of pooling unrelated groups' activity together — meaningless output on a database that currently has 4 active groups and 6 `BankBalance` documents. This mattered because `CLAUDE.md`'s Verification Loop Step 2 mandates running this script after any financial-logic change, and there was no working way to actually prove a single group's balance was correct.
  - **Fix:** every query scoped by `groupId`. New CLI: `--group <groupId>` audits one group; `--all` loops every non-deleted group and prints a per-group section plus a summary table; no args lists all groups with their balances and exits (instead of silently auditing an arbitrary one). Orphaned `BankBalance` documents (groupId with no matching `Group`, or whose `Group` has `deletedAt` set — there are 2 of these right now) are reported up front, every run, never modified. Exits non-zero if any audited group's discrepancy exceeds ZMW 1, so it can gate a release; exits 0 when clean.
  - Preserved exactly: the script stays strictly **read-only** (verified — no write calls anywhere in the file; it runs against the production Atlas database); `social_fund_credit`/`social_fund_debit` still hard-coded to `balanceEffect = 0`, not the default catch-all (see "Contributions Feature" notes below — a prior version of this script got this wrong once already); the bank balance formula matches "Financial Logic" above exactly; cycle scoping still follows the existing `archived: { $ne: true }` convention.
  - **Revolving loans (Phase 2, in progress on a feature branch) handled correctly:** disbursement and repayment still move through ordinary `loan`/`loan_payment` Transactions, so the formula is unchanged. Accrued interest (`revolvingMonthly.accrue()`) creates no Transaction and is correctly never expected in the audit — it's a balance restatement, not a cash movement. The cross-verification section's "total paid on loans" now sums a revolving loan's `entries[]` (`interest_payment`/`principal_payment`) instead of assuming every loan has `installments[]`.
  - **Verified against `--all` on the real (dev) database:** 3 of 4 active groups reconcile exactly (Test group 1, Grocery Savings Group, and a demo group with an active revolving loan — confirming the revolving-loan cross-check works against live data). William's Group shows a genuine ~K18,177 discrepancy, unrelated to this fix — confirmed pre-existing and internally self-consistent (transaction sums match actual Savings/Loan records exactly; the gap is between the transaction log and the recorded `BankBalance`, not within the log itself). This is dev/demo data from repeated test sessions, not live customer data — tracked for a cycle-reset cleanup alongside the eventual Coolify DB cutover, not chased as a bug here.
## [3.13.1] - 2026-08-11

### Fixed
- **Every dropdown in the app (16 files) rendered with the browser's native arrows instead of `UI_SPEC.md` §6.8's custom chevron.** Found while poking around the new Grocery Savings onboarding UI — the "Contribution Type" select in Record Contribution and the type filter on the Contributions page both showed the OS-native double-arrow icon. A sweep found the same missing-chevron gap in all 16 files with a `<select>` in the codebase (pre-existing, not introduced by Phase 1 — git blame traces the oldest instance back months), plus a few with additional deviations: `Contributions.jsx`'s filter was 36px tall against the spec's 48px, and `Users.jsx`/`AdminGroupDetail.jsx`/`BillingActivationDrawer.jsx`/`AdminAuditLog.jsx` used non-spec radius/font-size/no-tokens-at-all styling.
  - **Fix:** new canonical `components/ui/Select.jsx` — implements §6.8 exactly (48px height, spec border/radius, custom `ChevronDown` overlay, border-color focus state with no ring/shadow). All 16 files now use it; zero raw `<select>` elements remain in `src/`.
  - **Process fix, not just a code fix:** added a "UI Spec Compliance — Mandatory" section to `CLAUDE.md` under Frontend Architecture Patterns — any frontend work must check `UI_SPEC.md` for an existing component pattern before hand-rolling new className strings, unless explicitly told otherwise. `UI_SPEC.md` §6.8 updated to point at the new component as its canonical implementation.

## [3.13.0] - 2026-08-11

### Added
- **Configurable Group Rules, Phase 1: template + policy architecture.** Groundwork for the grocery-chilimba retrofit (`docs/plan_configurable_group_rules.md`), behaviour-neutral for every existing group.
  - New `GroupTemplate` model — a small platform catalogue (`village_bank`, `grocery_chilimba`), seeded by `scripts/seedGroupTemplates.js`. Copied into a group's own `GroupSettings` at creation, never referenced live.
  - `GroupSettings` gained `templateKey` + a `policies` subdocument (7 behavioural seams: loan accrual, arrears, loan limit, concurrent loans, interest obligation, cycle end, exit), all defaulting to the `village_bank` shape so existing groups are bit-identical. `scripts/backfillGroupSettingsPolicies.js` persists real per-group values (not yet run against production).
  - New `utils/strategies/loanAccrual/` registry (`scheduledReducing`, `scheduledFlat`) wrapping `loanCalculator.js` unchanged — `loanController.js` and `paymentController.js` now resolve the strategy from settings instead of calling `calculateLoanSchedule` directly. `interestMethod` stays authoritative for scheduled groups so an existing Settings-drawer edit still takes effect.
  - `PUT /api/group-settings/template` — separate, guarded endpoint for switching a group's template; refuses mid-cycle switches (any non-archived `Transaction` present) to avoid silently restating open loans. `GET /api/group-templates` serves the catalogue to the onboarding wizard.
  - `pages/Onboarding.jsx` — new first step (template selection); Lending Rules and Fine Rules now render conditionally on the chosen template's policies/features (a `grocery_chilimba` selection skips Fine Rules entirely and swaps in an interest-quota field). Not verified live in a browser (requires a real Clerk session) — verified via `pnpm build` and code review.
  - Gate: all 64 backend tests pass unchanged; `paymentController.test.js`'s 7 cases specifically verify the extracted payment-allocation logic is byte-identical to the pre-Phase-1 inline version.
  - Architecture notes: `CLAUDE.md` § "Configurable Group Rules (Phase 1)".

## [3.12.7] - 2026-08-11

### Fixed
- **Desktop sidebar could disagree with `TopBar`/mobile drawer about admin mode.** `TopBar.jsx`'s "Account Settings" menu item called `navigate('/settings')` unconditionally, even while `adminMode` was true — `/settings` is only routed through the regular `Layout`/`AppShell` (never `AdminShell`), so a super admin clicking it from Platform Admin mode landed on the regular group's `DesktopSidebar` while `TopBar` kept showing "Platform Admin" and the mobile hamburger kept showing the admin nav (both of those are driven by the shared `adminMode` context value, not by which Shell actually mounted). Same underlying class of bug as 3.12.5/3.12.6 — a layout piece not staying in sync with `adminMode` — just surfacing on the desktop sidebar instead of the mobile drawer or header label this time.
  - **Fix:** "Account Settings" now exits admin mode before navigating there. More importantly, `AppShell` and `AdminShell` are now self-correcting: `AppShell` forces `adminMode` false whenever it mounts (it only ever renders on non-admin routes), and `AdminShell` forces `adminMode` true whenever it mounts (it only ever renders on `/admin/*`). This closes the whole class of leak, not just the one call site — including browser back/forward into a stale route, a stale `sessionStorage` flag from a prior session, or a future nav link that forgets to toggle admin mode explicitly.
  - Added `applyAdminMode(bool)` to `store/auth.jsx` (alongside the existing `toggleAdminMode`) so shells can force a specific value instead of only flipping it.
  - Regression test added: `src/__tests__/AdminModeSwitch.test.js`, exercising the real `App.jsx` routes with a mocked super-admin auth context. Also added `@/` alias resolution to `jest.config.js` and switched `babel.config.cjs` to the automatic JSX runtime — neither was needed until this test exercised the full route tree, which none of the existing tests did.
  - Separately investigated a suspected reload race in `store/auth.jsx` (typing an `/admin/*` URL and reloading might wipe `adminMode` before Clerk confirms the session): the effect already guards on `if (!isLoaded) return;` before checking `isSignedIn`, so the naive version of that race isn't present. Not fully ruled out — Clerk's `isLoaded`/`isSignedIn` handoff timing on hydration can't be verified without a live session — but the new `AdminShell` self-correction effect would paper over it anyway (it forces `adminMode` back to `true` once `AdminShell` actually mounts on an `/admin/*` route).

## [3.12.6] - 2026-08-10

### Fixed
- **`TopBar` header showed "My Group" while in Platform Admin mode.** `groupLabel` fell back to a hardcoded `'My Group'` whenever `user.groupName` was unset — true for a super admin with no group of their own, which is the normal case in Platform Admin mode. Now shows "Platform Admin" when `adminMode` is true, matching `AdminSidebar`'s own labeling. Verified with a dummy super admin account: header reads "Platform Admin" while in admin mode, and correctly reverts to "My Group" when switching back. Build clean.

### Infra
- The 3.12.5 frontend deploy failed during the Nixpacks build's Nix package-fetch/garbage-collection phase (before the app's own code was even built) — unrelated to the code change itself. Disk on the Coolify host was at 80% with 6.5GB of reclaimable Docker images/build cache; cleared via `docker system prune -a -f` (down to 61%) before retrying with this release. This was the first frontend deploy since the 2026-08-09 Docker 27→29 upgrade; watching for any recurrence to rule in/out a BuildKit-related regression versus a one-off resource/network blip.

## [3.12.5] - 2026-08-10

### Fixed
- **Super admin mobile hamburger menu showed the regular group nav instead of the admin nav.** `AdminShell.jsx` (the platform-admin layout) reuses the shared `TopBar.jsx`, but `TopBar`'s hamburger button was hardcoded to always open `MobileNavDrawer` — the member-group nav (Dashboard/Members/Savings/Loans/Contributions/Reports/Operations/Settings) — regardless of `adminMode`. It never checked whether the signed-in user was in Platform Admin mode. Desktop was unaffected since `AdminSidebar.jsx` is a separate, correctly-scoped component. On mobile, this meant a super admin in Platform Admin mode had no way to reach `/admin/support`, `/admin/super-admins`, or `/admin/audit` via the hamburger, and `AdminMobileBottomNav`'s 4 icons (Overview/Groups/Super Admins/Audit) don't include Support either — so **Support was completely unreachable on mobile while in admin mode**, only visible on desktop.
  - Reported by William Mweemba against his own super admin account (screenshots of desktop vs. mobile menus).
  - **Fix:** new `AdminMobileNavDrawer.jsx`, mirroring `AdminSidebar.jsx`'s nav items (Overview, All Groups, Support, Super Admins, Audit Log) plus an Exit Admin Mode action. `TopBar.jsx` now renders it instead of the regular `MobileNavDrawer` when `adminMode` is true.
  - Verified with a dummy super admin account created in dev (test Clerk user + a `SuperAdmin` record, both cleaned up after): confirmed the mobile hamburger now shows the correct 5-item admin nav with "Platform Admin" labeling, and that tapping "Support" correctly navigates to `/admin/support` and renders the ticket inbox — previously unreachable on mobile at all. Regular (non-admin) mobile nav unaffected. Build clean.

## [3.12.4] - 2026-08-09

### Fixed
- **Critical: every core financial write action silently failed on mobile — Record Savings, Add Loan, Add Contribution, and Record Social Fund Expense (both on the Contributions page and the Operations page).** Root cause was in the shared `SlideoverDrawer.jsx`: it rendered its `children` **twice** in the DOM — once for the desktop layout (`hidden md:flex`), once for mobile (`md:hidden`) — with CSS hiding whichever didn't match the current viewport. The drawer's submit button lives in its `footer` prop and targets its form via the HTML `form="..."` attribute, which resolves via `getElementById` and always binds to the *first* matching element in DOM order — the desktop copy — regardless of which one is actually visible. For forms built as their own reusable component with independent internal state (`AddSavingsForm`, `AddLoanForm`, `AddContributionForm`, `RecordSocialFundExpenseForm`), being duplicated into two DOM positions meant **two separate React instances with divergent state**. On a phone: the user fills in the visible mobile copy correctly, taps submit, and the browser submits the *other*, still-blank desktop copy instead. Its required fields fail native HTML validation and the submission is blocked before it ever reaches React — no error, no network request, nothing. Reported by a real user (Simon Peter, Grocery Savings Group) as "the Record Savings button is not responsive"; reproduced directly (`document.getElementById('add-savings-form')` resolved to the hidden, empty copy; a real submit produced zero network activity) before fixing.
  - Not affected, and confirmed why: Support tickets, Fine Rules, Group Profile, Financial Rules editing (and very likely Edit/Invite Member) keep their form state in the *same* component that renders the drawer, so both DOM copies stay in sync automatically — no divergence, no bug. Verified Support tickets submit cleanly (`201`) at the same mobile viewport that broke Savings.
  - **Fix:** `SlideoverDrawer.jsx` now renders `children` **once**. Desktop-vs-mobile positioning (right-side panel vs. bottom sheet) and the slide-in animation direction are both handled with responsive Tailwind classes on a single element instead of two separate mounted copies. This fixes all four affected forms in one change since they all go through this shared component.
  - Verified end-to-end at both mobile (375px) and desktop viewports, both against a fresh Clerk test account: `formCount` for `#add-savings-form`/`#add-loan-form` confirmed as exactly 1 post-fix (was 2), and a real Record Savings submission returned `201 Created` at mobile viewport where it previously produced no network activity at all. Visual desktop layout unchanged (screenshot-verified). `npm run build` and `eslint` both clean.

## [3.12.3] - 2026-08-09

### Fixed
- **Self-onboarded admins stuck showing "Pending" forever on the Members page**: `isPending` (`MembersPage.jsx`) is driven by `GroupMember.isVerified`, which is meant to flip `true` automatically — either when a group is created (the creator is inherently verified, they just authenticated via Clerk to create it) or when an invited member accepts their invite (via the Clerk `user.created` webhook, `webhookRoutes.js`). `groupController.createGroup` was setting `clerkUserId` on the admin's own `GroupMember` record but never setting `isVerified: true`, so every self-onboarded group admin showed a permanent "Pending" badge on their own row — cosmetic (it doesn't block any feature) but confusing, and indistinguishable from a real invite-approval gate that doesn't actually exist anywhere in the app. `scripts/backfillVerified.js` had already patched this once before as a one-time data fix, but the root cause in `createGroup` was never fixed, so it kept recurring for every new self-onboarded admin since. Fixed by adding `isVerified: true` to the `GroupMember.create(...)` call in `createGroup`. Also corrected the one existing live case found (Simon Peter / Grocery Savings Group) directly in production.

### Docs
- **Corrected the 3.12.2 database documentation** — that entry claimed production had moved off MongoDB Atlas to a self-hosted Mongo on Coolify. That was wrong (a mixup with a different app hosted on the same box). Verified 2026-08-09 by reading `MONGODB_URI` directly off the live `api.chama360.nxhub.online` container: **MongoDB Atlas is the real, current production database**, and there is no separate dev/staging database yet — local `.env` and manual scripts point at the same live data. `CLAUDE.md`/`README.md` corrected back. A future migration to a self-hosted Coolify Mongo (matching the other apps on the host) is planned but not yet scheduled.

---

## [3.12.2] - 2026-08-09

### Fixed
- **Support ticket submission failing for members with no email on file**: `supportController.createRequest` resolved identity from `req.member` and passed `email` straight into `new SupportRequest({...})` without checking it was present. `GroupMember.email` is optional (`models/GroupMember.js`) and, critically, **the group-creation flow never sets it** — `groupController.createGroup` only writes `name`/`phone` onto the admin's own `GroupMember` record (`treasurerName`/`phone` from the onboarding wizard; no email field exists in that step at all). Any group admin who signed up and created their own group therefore had a blank `email`, and hitting Submit on a support ticket threw an uncaught Mongoose `ValidationError` (`SupportRequest.email` is `required: true`), surfacing to the user as a generic "Failed to submit support request" 500. Fixed in `supportController.js`: falls back to the user's Clerk-verified primary email when `req.member.email` is blank; if that's also unavailable, returns a clear `400` ("Your account is missing an email address...") instead of a 500.

### Added
- **Self-service "add my email" profile completion**: since the root cause above means *any* admin who onboarded their own group can be missing an email (not just via support tickets — it also silently blocks Resend notifications), added a proper fix rather than only a better error message. New endpoint `PUT /api/users/me/email` (`routes/users.js`, `userController.updateMyEmail`) lets any authenticated group member set their own email, scoped to their own `GroupMember` record — no admin role required, and deliberately **not** gated by `checkTrial` so a lapsed trial can't trap someone in the same hole. New `ProfileEmailBanner.jsx` component (mounted in `AppShell.jsx` next to `TrialBanner`) shows a persistent, low-friction banner — "Your account has no email on file..." with an inline "Add Email" field — to anyone signed in with no email on record, so the gap surfaces immediately instead of being discovered via a failed action later.
- Verified end-to-end in a browser walkthrough against the dev database (MongoDB Atlas — see Docs note below): fresh signup → onboarding wizard (confirmed it collects no email) → dashboard → banner appears → Add Email → `PUT /api/users/me/email` 200s → banner clears → email confirmed persisted in Members list → survives a full reload.

### Docs
- **Corrected stale "Atlas is production" framing**: `CLAUDE.md` and `README.md` both still described MongoDB Atlas as the production cluster. Production was migrated to a self-hosted Mongo on Coolify at some point after those docs were written; Atlas now holds dev/test data only. Both docs updated to state this explicitly, including a note that local `mern_vb_backend/.env` points `MONGODB_URI` at Atlas, so a local `pnpm dev` run cannot reach real production data. (Second-brain `ventures/saas/chama360/_overview.md` updated to match.)

---

## [3.12.1] - 2026-07-12

### Changed
- **Pricing update — Starter ZMW150→200, Standard ZMW250→300**: `config/plans.js` (the single source of truth) updated to the reconciled prices agreed with the second-brain pricing one-pager (member limits unchanged: Starter 20, Standard 40). `Welcome.jsx`'s public pricing copy updated to match — it hardcodes the price text rather than fetching it, unlike `UpgradePage.jsx` which already reads live from `GET /api/billing/plans` and needed no change.
- **`platformAdminController.js` MRR estimate now imports from `config/plans.js`** instead of a second hardcoded `starterPrice` constant that had drifted out of sync with the real plan price — the duplicate was the direct cause of this pricing update needing three separate edits instead of one.

## [3.12.0] - 2026-07-10

### Added
- **Mobile navigation drawer**: `Savings`, `Loans`, `Contributions`, `Operations`, and `Upgrade` had zero mobile access path — the bottom nav only covers Dashboard/Members/+/Reports/Settings, and the "+" Action Sheet only offered indirect shortcuts to Savings/Loans. Added a hamburger icon to `TopBar.jsx` (mobile-only) that opens a new `MobileNavDrawer.jsx`, sliding in from the left with the full nav list — mirrors `DesktopSidebar.jsx` exactly via a newly shared `layout/navItems.js` module, including role-based filtering (Operations stays admin/treasurer/loan_officer-only). `UI_SPEC.md` §6.1 had called for a hamburger menu that was never implemented; this fulfils that gap using the app's actual current header design rather than the unbuilt spec mockup.
- **`hooks/useDrawerLifecycle.js`**: shared ESC-key-close + body-scroll-lock behavior, extracted from `SlideoverDrawer.jsx` and reused by the new `MobileNavDrawer.jsx` so the same overlay lifecycle logic isn't duplicated a third time.

### Fixed
- **Sidebar/drawer trial card mislabeled paid accounts**: `DesktopSidebar.jsx`'s bottom trial-status card (and the copy carried into the new `MobileNavDrawer.jsx`) checked `trialActive` only, so a paid-and-active group (e.g. Williams Group on the Starter plan) still showed "Trial Active · 15 days remaining · Upgrade" — the same blind spot already fixed on the Settings page's Billing card in 3.11.0, but never applied to these two nav surfaces. Extracted a shared `layout/PlanStatusCard.jsx` component (paid → `{Plan} Plan — Active` + member count, trial → the existing countdown card) used by both `DesktopSidebar.jsx` and `MobileNavDrawer.jsx`, so the three surfaces (Settings, desktop sidebar, mobile drawer) can no longer drift out of sync on this logic again.

---

## [3.11.0] - 2026-07-10

### Added
- **Plan tier persistence + member-limit enforcement (Starter/Standard)**: `Group.plan` (`starter` | `standard`, default `null`) is now persisted when a super admin activates billing (`adminBillingController.activate`), instead of being logged to the audit trail and discarded. `mern_vb_backend/config/plans.js` is the new single source of truth for both tiers — Starter: ZMW 150/month, 20-member limit; Standard: ZMW 250/month, 40-member limit — replacing two previously disconnected, price-only `PLANS` objects (`adminBillingController.js`, `UpgradePage.jsx`).
- **Grandfather + soft-cap member limit**: adding a new member is blocked once a group's active member count reaches its plan's `memberLimit`, enforced at both real member-creation entry points (`inviteController.inviteByEmail` and `inviteController.acceptInvite`) via a shared `utils/planLimits.js` helper. Existing members are never touched, deactivated, or removed by a downgrade — only the creation of *new* members is blocked until the group is back under its limit or upgrades. Legacy paid groups with no `plan` assigned fall back to the Starter limit (never unlimited).
- **`GET /api/billing/plans`**: new authenticated (non-admin) endpoint backed by the shared plan config, so `UpgradePage.jsx` no longer hardcodes prices/member limits and can't drift out of sync with what's actually enforced.
- **`scripts/backfillGroupPlans.js`**: one-time, idempotent, dry-run-by-default script (same safety convention as `scripts/seedContributionDefaults.js`) that assigns a `plan` to every existing paid group with none set, based on current active member count (≤20 → Starter, else → Standard) — so no existing group is silently capped by a default it never chose.
- **Settings — Billing card shows plan + member count**: for paid groups, the Billing section now displays `{Plan} Plan — Active` with an `X / limit members` line, sourced from `/auth/me` (extended with `plan`, `memberCount`, `memberLimit`). The member-invite drawer (`MembersPage.jsx`) surfaces a `member_limit_reached` API error inline with an "Upgrade your plan" link, instead of a generic failure message.
- **`FineRulesDrawer.jsx`**: new dedicated slide-over for editing `overdueFineAmount`, `lateFineType`, and `partialPaymentFineAmount`. Previously, no such component existed — the Fine Rules section's Edit button was wired to the same state as the Financial Rules button, so it incorrectly opened `FinancialRulesDrawer` (titled "Edit Financial Rules") every time. `partialPaymentFineAmount` was moved out of `FinancialRulesDrawer.jsx` into the new drawer to avoid the same field being editable in two places.

### Fixed
- **Billing status blind spot — `paidUntil` not checked in `/auth/me`**: `authController.js`'s `trialActive` computation previously checked `group.isPaid` only, never `group.paidUntil`. A paid group whose subscription lapsed would still be shown "Trial Active" in the Settings UI even though `checkTrial.js` (the actual write-gate middleware) had already started blocking new records — the two disagreed. Fixed by computing `paidActive` the same way `checkTrial.js` does (`isPaid && (!paidUntil || paidUntil > now)`) before folding it into `trialActive`.

---

## [3.10.3] - 2026-07-05

### Added
- **SEO + AI crawler visibility**: added `robots.txt`, `sitemap.xml`, and `llms.txt` to `mern-vb-frontend/public/`. Scoped to the app's actual public surface — `/`, `/sign-in`, `/sign-up` — since Chama360 is an authenticated SaaS product with no public marketing page (`/` redirects to `/dashboard`; everything else requires sign-in). `robots.txt` explicitly disallows all app/API routes while allowing named AI crawlers (GPTBot, ClaudeBot, PerplexityBot, GoogleOther, Amazonbot, Applebot) and standard search engine bots on the public pages.
- **Meta tags, Open Graph, Twitter Card, and Schema.org JSON-LD** (`SoftwareApplication`) added to `mern-vb-frontend/index.html`.
- **og:image asset**: `mern-vb-frontend/public/assets/images/og-cover.webp` (1200×630, ~24KB) — brand-gradient card with the app mark, wordmark, and feature pills, matching the existing icon/favicon gradient (`#D6622A` → `#B04216`). Rendered from an HTML template via headless Chrome and encoded to WebP.
- **Google Search Console verification**: added `google-site-verification` meta tag to `index.html` for the `https://chama360.nxhub.online/` property. Verified as a separate URL-prefix property (not a domain-wide property) since `chama360.nxhub.online` and `bazabooks.nxhub.online` are distinct products sharing the `nxhub.online` domain and should not share Search Console data.

### Fixed
- **Stale Netlify domain references**: the app moved from Netlify to Coolify (`https://chama360.nxhub.online`) some time ago, but `CLAUDE.md`'s "Live URL"/CORS notes and `mern_vb_backend/controllers/inviteController.js`'s `FRONTEND_URL` fallback default still pointed at the retired `villagebanking.netlify.app`. If `FRONTEND_URL` were ever unset in production, invite emails would have linked to a dead domain. Both corrected to `https://chama360.nxhub.online`.

---

## [3.10.2] - 2026-06-27

### Changed
- **Support FAB icon — lifebuoy → question mark**: replaced `LifeBuoy` with `CircleHelp` (lucide-react) in `HelpSupport.jsx`. Aligns with NS-005 §6.3 spec which explicitly requires a question-mark icon for the help FAB.

---

## [3.10.1] - 2026-06-27

### Changed
- **`CLAUDE.md` — "Second Brain Context" section added**: documents the read-only relationship to the `wsm-second-brain` repo. Specifies which files to pull and when (billing/subscription logic, security audits, in-app support work), and instructs the assistant never to write or commit inside that path from a Chama360 session.

---

## [3.10.0] - 2026-05-29

### Added
- **Flexible partial loan payments**: members can now make payments that cover only the interest portion of an installment and carry the principal forward. The installment state `paid=false` with `paidAmount>0` is fully supported and preserved across subsequent payments — a top-up payment later in the cycle picks up the same installment and credits the remaining principal correctly.
- **Optional auto-fine on partial payment** (`GroupSettings.partialPaymentFineAmount`): treasurers can configure a fixed-amount fine (in ZMW) that is automatically issued whenever a member covers the interest but does not clear the principal. Default is `0` (no fine) — zero behavior change for existing groups. Configurable per group in the onboarding wizard (Step 3 "Fine Rules") and in Settings → Financial Rules.
- **`Fine` model — `loanId` and `installmentMonth` fields**: two new nullable reference fields added to `Fine.js`. Used for field-based duplicate prevention — a group can only hold one non-cancelled auto-fine per loan installment. Voiding the fine re-opens the slot. Existing fine documents remain valid (fields default to `null`); no migration required.
- **Duplicate-fine guard**: the repayment handler checks for an existing non-cancelled fine with the same `loanId` + `installmentMonth` before creating a new one. If a member makes multiple sub-full payments against the same installment, only one auto-fine is issued.
- **Atomic session integration**: the auto-fine block runs inside the existing `paymentController.repayment` manual MongoDB transaction, after the installment mutation, bank balance update, and Transaction log but before `commitTransaction`. If fine creation throws, the entire payment rolls back — no orphan fines, no balance drift.
- **Onboarding wizard — "Partial payment fine" input** (Step 3): `type="number"`, default `0`, with helper text explaining the rule. Included in the POST `/api/groups` body and shown in the Step 4 confirmation summary.
- **Settings page — "Partial Payment Fine" read field**: displayed in the Fine Rules section, formatted as `K{amount}` or `"None"` when zero. Fine Rules section now has an Edit button wired to the existing Financial Rules drawer.
- **`FinancialRulesDrawer.jsx` — `partialPaymentFineAmount` input**: editable number field included in the PUT `/api/group-settings` payload. Already passes the server-side `allowedFields` whitelist.
- **Backend tests** (`tests/paymentController.test.js`): 7 new integration tests using `MongoMemoryReplSet`. Covers: interest-only payment fires fine (setting > 0), interest-only payment fires no fine (setting = 0), full installment payment fires no fine, duplicate-fine prevention (second sub-full payment on same installment → still one fine), session rollback when `Fine.create` throws (payment + balance + transaction all rolled back), payment below interest fires no fine, overpayment spanning two installments produces fine only on the partial month.

### Changed
- **`GroupSettings` schema**: added `partialPaymentFineAmount: { type: Number, default: 0, min: 0 }`. Non-required with a default, so existing documents are unaffected.
- **`groupSettingsController.updateGroupSettings`**: `partialPaymentFineAmount` added to the `allowedFields` whitelist so Settings-page edits persist.
- **`groupController.createGroup` and `adminGroupsController.createGroup`**: both seed `partialPaymentFineAmount: 0` in their `GroupSettings.create` payload.

### Fixed (data safety)
- **Retired `scripts/fixCorruptedLoan.js`** → renamed to `RETIRED_fixCorruptedLoan.js` with a header warning. The script reset any installment with `paid=false && paidAmount>0` to `paidAmount=0`, which would silently destroy legitimate partial payment records after this release. The script must not be run against any database using v3.10.0+.
- **CLAUDE.md Known History #7 updated**: `paid=false && paidAmount>0` is now documented as a valid state. Corruption is defined only as `paidAmount > installment.total`.

---

## [3.9.1] - 2026-05-28

### Added
- **Contributions page (`/contributions`)**: new full-page view accessible to all authenticated users. Shows two summary cards (total collected with main/fund split, and current social fund balance), then a two-tab layout — "Member Contributions" and "Social Fund". Contributions tab groups entries by member in an accordion (matching the Savings page pattern) with type badge, routing badge (Main / Social Fund), and an override warning when the recorder flipped the type's default routing. A type-filter dropdown narrows the list by contribution type. Social Fund tab shows a balance hero card with an inline "+ Expense" button for admin/treasurer, plus a combined ledger of all credits and expenses sorted newest-first with a running balance column.
- **Contribution Types settings panel (`ContributionTypesManager`)**: new settings section visible to admin and treasurer only. Lists all `ContributionType` documents for the group with their routing badge (Main Account / Social Fund) and active/inactive status. Inline "Add Type" form with a two-button routing selector that makes it visually obvious where money goes. Existing non-default types can be renamed inline. Active/inactive is toggled with a single click — deactivated types stop accepting new contributions but historical records remain intact.
- **Add Contribution form** (`AddContributionForm`): slide-over drawer form matching the `AddSavingsForm` pattern. Member select, type dropdown (fetches active types from `GET /api/contribution-types?active=true`), amount, date, notes. After a type is selected, a routing toggle appears pre-filled from the type's default and is fully editable — a "routing overridden" warning appears when the recorder changes it. Dispatches a `contributionsChanged` window event on success so the dashboard and contributions page refresh automatically.
- **Record Social Fund Expense form** (`RecordSocialFundExpenseForm`): slide-over drawer form with amount, category dropdown (Birthday / Bereavement / Stationery / Refreshments / Other), required description, date, and an optional member beneficiary via `MemberSelect`. Dispatches `contributionsChanged` on success.
- **Social Fund Balance card on Dashboard**: `Dashboard.jsx` now fetches `GET /api/social-fund/balance` in its existing `Promise.all` alongside savings, bank balance, and fines. `DashboardStatsCard` updated to show two side-by-side hero cards — "Bank Balance" (lending pool, dark background) and "Social Fund" (light card, blue accent). Hero card relabelled from "Total Group Balance" to "Bank Balance" to disambiguate the two pots. Dashboard listens to both `loanDataChanged` and `contributionsChanged` events to stay current.
- **Contributions action group in OperationsPage**: new "Contributions" section between Fines and Administration with two action cards — "Record Contribution" (admin/treasurer/loan_officer) and "Record Social Fund Expense" (admin/treasurer only). Both open `SlideoverDrawer` forms inline.
- **Navigation**: "Contributions" link added to `DesktopSidebar` between Loans and Reports using the `Coins` icon from lucide-react.

### Fixed
- **`DashboardStatsCard` test updated**: the hero card text changed from "Total Group Balance" to "Bank Balance"; `src/__tests__/DashboardStatsCard.test.js` updated to match.

---

## [3.9.0] - 2026-05-28

### Added
- **Contributions feature — dual-balance backend**: groups can now record member contributions that route to one of two separate pots. "Admin Fee" and similar operational collections credit the main lending pool (`BankBalance`); "Social Fund" contributions credit a separate non-lendable pot (`SocialFundBalance`). The recorder can override the type's default routing per transaction; the override is stored immutably on the `Contribution` row (`overrodeDefault: true`) and never re-derived.
- **`ContributionType` model**: treasurer-configured catalog of contribution kinds per group. Case-insensitive unique index prevents "Admin fee" / "Admin Fee" duplicates. Types are never hard-deleted — only toggled via `active` — so historical `Contribution` rows always have a valid `contributionTypeId`. Two defaults seeded on every new group: "Admin Fee" (→ main balance) and "Social Fund" (→ social fund pot).
- **`Contribution` model**: one row per recorded contribution. Stores a denormalized `typeName` snapshot (preserves display even if the type is later renamed) and the resolved `affectsMainBalance` value at record time (self-describing for audit/reports regardless of subsequent type changes — same defensive pattern as `Fine.username`).
- **`SocialFundBalance` model**: single-document social fund pot per group; structurally mirrors `BankBalance`. `updateSocialFundBalance(amount, groupId, session)` helper in `socialFundController.js` mirrors `updateBankBalance`.
- **`SocialFundExpense` model**: debit side of the social fund mini-ledger. Amount stored positive; direction implied by the `social_fund_debit` transaction type. Supports optional `beneficiaryMemberId` (internal member) or `beneficiaryName` (external free-text payee). Includes `cancelled`/`cancelledAt`/`cancelReason` fields ready for a future void endpoint.
- **Transaction type enum extended**: three new types — `contribution` (main-balance credit), `social_fund_credit` (social fund credit), `social_fund_debit` (social fund debit). `social_fund_*` types are explicitly excluded from the main-balance audit to prevent false discrepancies.
- **API routes** (`POST/GET /api/contribution-types`, `PATCH /api/contribution-types/:id`, `POST/GET /api/contributions`, `GET /api/social-fund/balance`, `POST/GET /api/social-fund/expenses`): full middleware chain (`verifyToken → resolveGroup → checkTrial → allowRoles`). Members are read-only on all contribution endpoints; only admin/treasurer can manage types or record expenses; admin/treasurer/loan_officer can record contributions.
- **Atomic flows** (`session.withTransaction`): both `recordContribution` and `recordExpense` are fully atomic — Contribution/Expense row → Transaction log → balance mutation → back-link save, all in one session. Any failure rolls back completely; no partial writes are possible.
- **Overspend guard**: `recordExpense` reads the current `SocialFundBalance` inside the transaction and rejects any expense that would take the balance negative. Returns 400 with the available balance in the error message.
- **Group seeding**: `groupController.createGroup` and `adminGroupsController.createGroup` both seed a zeroed `SocialFundBalance` and the two default `ContributionType` docs inside their existing `withTransaction`, so a group is never half-provisioned. Uses `{ ordered: true }` on `ContributionType.create` (required by Mongoose 8.x for multi-doc inserts within a session).
- **`scripts/seedContributionDefaults.js`**: idempotent backfill script for existing groups created before this feature. Iterates all non-deleted groups; creates `SocialFundBalance` and the two default types only if missing. Safe to re-run.
- **`scripts/auditSocialFund.js`**: dedicated social fund balance audit — replays all `social_fund_credit` / `social_fund_debit` transactions and compares the calculated total to the stored `SocialFundBalance`.
- **`scripts/auditBankBalance.js` patched**: added explicit `case 'contribution': balanceEffect = amount` and `case 'social_fund_credit': case 'social_fund_debit': balanceEffect = 0` branches. The previous `default: balanceEffect = amount` catch-all would have silently folded social-fund transactions into the main-balance calculation and reported false discrepancies.
- **Backend tests** (`tests/contributionController.test.js`): 10 Jest tests using `MongoMemoryReplSet` (replica set required for `session.withTransaction`). Covers: main-balance happy path (asserts BankBalance +amount, SocialFundBalance unchanged), social-fund happy path (asserts SocialFundBalance +amount, BankBalance unchanged), per-transaction override toggle (stored `overrodeDefault: true`), rollback/no-partial-writes on invalid type, expense reduces social fund balance, overspend guard 400, member 403 on record and type-create, cross-group isolation, new-group seeding verification.

---

## [3.8.2] - 2026-05-28

### Added
- **Loan repayment schedule — running outstanding balance column**: each installment row in the repayment schedule now shows a "Bal" column — the remaining principal owed after that installment's principal slice is paid. Computed as a running total starting at the full loan amount, subtracting each installment's principal in sequence; the final row always shows K0. The opening loan amount is displayed as a label ("Loan Amount: K[X]") above the table for reference. "Principal:" / "Interest:" labels abbreviated to "P:" / "Int:" to keep the row compact on mobile now that an extra column is present.
- **Partial payment state indicator**: when an installment has `paidAmount > 0` but `paid = false` (partial payment), a second line appears beneath the row showing `Interest: Paid ✓ | Principal: K[X] remaining` (or `Interest: K[X] paid` if interest itself is partially covered). Replaces the previous undifferentiated "Remaining" figure with an unambiguous breakdown of which portion of the installment has been settled.

---

## [3.8.1] - 2026-05-06

### Fixed
- **Support + upgrade request emails not sending in production**: both `supportController.js` and `billingController.js` resolved the notification recipient as `process.env.ADMIN_EMAIL` only. The Coolify deployment has `SUPER_ADMIN_EMAIL` configured but not `ADMIN_EMAIL`, so the `if (RESEND_API_KEY && ADMIN_EMAIL)` guard was always false and the email block was silently skipped — visible in the admin inbox as "Email: Not sent" with no error recorded. Fixed by resolving the address as `ADMIN_EMAIL || SUPER_ADMIN_EMAIL` in both controllers. No new env var is required on Coolify; `ADMIN_EMAIL` takes precedence if added later.

---

## [3.8.0] - 2026-05-06

### Added
- **In-app Help & Support — user-facing ticket submission**: a floating `LifeBuoy` FAB button appears in all authenticated shells (regular `AppShell` and `AdminShell`), positioned above the mobile bottom nav (`bottom-24`) and in the viewport corner on desktop (`bottom-6`). Clicking opens a `SupportRequestDrawer` — a `SlideoverDrawer` form that pre-fills Name and Email from Clerk auth, accepts Phone, Category, and Description, then POSTs to `POST /api/support/request`. On success the drawer transitions to a confirmation screen showing the ticket ID. A "Help & Support" menu item was also added to the top-bar avatar dropdown, dispatching a `window.openSupport` event to the same drawer via the event-bus pattern already used in this codebase.
- **In-app Help & Support — backend endpoint**: `POST /api/support/request` persists a `SupportRequest` MongoDB document (model: `mern_vb_backend/models/SupportRequest.js`) then fires a best-effort Telegram notification and optional Resend email, both mirroring the existing `billingController.js` pattern. The route is intentionally NOT gated by `checkTrial` so expired-trial users can still report billing or access problems. User identity (name, email, role, group) is resolved server-side from `req.member` or Clerk's `clerkClient.users.getUser` for super admins without a group membership. User-supplied text fields are HTML-escaped before interpolation into the Telegram message to prevent parse-mode breakage. Notification failures are recorded on the document (`notifyError`, `notifiedTelegramAt`) without failing the 201 response.
- **Support admin inbox (`/admin/support`)**: new `AdminSupportInbox` page, accessible to super admins only, showing all support tickets in a desktop table / mobile card layout with debounced full-text search and status filter pills (All / Open / In Progress / Resolved / Closed). Clicking any row opens a `DetailDrawer` that displays all ticket fields and allows the super admin to update the status and add a resolution note via `PATCH /api/admin/support/:id`. First transition to `resolved` or `closed` snapshots `resolvedAt` and `resolvedBy`; subsequent transitions do not overwrite those fields. The "Support" nav item was added to `AdminSidebar` between "All Groups" and "Super Admins".
- **`SupportRequest` Mongoose model** with full schema: `clerkUserId`, `name`, `email`, `phone`, `role`, `groupName` (snapshot), `category` (enum: `error`, `question`, `feature_request`, `billing`, `other`), `description` (max 4000 chars), `pagePath`, `userAgent`, `status` (enum: `open` → `in_progress` → `resolved` → `closed`), `resolutionNote`, `resolvedAt`, `resolvedBy`, notification audit fields, compound indexes on `status + createdAt`.
- **Backend tests** (`tests/supportController.test.js`): 13 Jest + Supertest tests covering happy-path creation, Telegram failure tolerance, all validation errors (phone, category, description), 401 unauthenticated, 403 non-super-admin, paginated list with status filter, status transition, idempotent `resolvedAt`, and invalid status 400. Uses `mongodb-memory-server` for DB isolation; mocks `@clerk/express`, `resend`, `fetch`, `resolveGroup`, and `requireSuperAdmin`.
- **Frontend tests** (`src/__tests__/SupportRequestDrawer.test.js`): 6 tests covering read-only pre-fill, all inline validation errors, confirmation-view transition on success, and error-banner on failure.
- **`setupTests.js` — `TextEncoder`/`TextDecoder` polyfills**: react-router-dom v7 requires these globals in the jsdom test environment; added to `src/setupTests.js`.
- **`SlideoverDrawer.jsx` — `React` import added**: required for tests using babel-jest (no automatic JSX runtime configured); does not affect production build.

### Fixed (UI_SPEC.md compliance — new components only)
- **Drawer footer buttons use `rounded-md` not `rounded-full`** (§6.15): the spec explicitly states footer action buttons must not be pill-shaped (`--radius-md`, not pill). Both the "Send Request" button in `SupportRequestDrawer` and the "Save" button in `AdminSupportInbox`'s `DetailDrawer` were corrected from `rounded-full` to `rounded-md`.
- **Status badges in `AdminSupportInbox` corrected to spec** (§6.14 / §11.2): updated from `font-medium px-2` to `font-semibold uppercase tracking-wide px-2.5` to match the canonical badge pattern.
- **Empty state in `AdminSupportInbox` has dashed border** (§6.9): added `border border-dashed border-border-dashed` to the empty-state container as required.
- **FAB button `shadow-lg` removed** (§5): the spec prohibits box shadows everywhere; removed `shadow-lg` from the floating help button in `HelpSupport.jsx`.

---

## [3.7.1] - 2026-05-06

### Fixed
- **Savings page — merged member's new entries appear under phantom group**: after the Farai/Katongo record merge, the old soft-deleted `GroupMember` records still existed in the database with earlier ObjectIds. All six `GroupMember.findOne({ name, groupScope })` calls across `savingsController`, `loanController`, and `paymentController` lacked `active: true, deletedAt: null` filters, so MongoDB returned the soft-deleted record first in natural order. New savings, loans, and fines were therefore attached to the deleted record's `_id` instead of the active one — causing data to appear as a separate phantom group on the savings page rather than under the merged member. Fixed by adding `active: true, deletedAt: null` to all six lookup sites.
- **Farai Liwewe — month 5 saving re-pointed to correct record**: the month 5 saving added during post-merge testing was attached to the old soft-deleted `_id` before the above fix was deployed. Corrected directly in production via `Saving.updateMany({ userId: oldId }, { $set: { userId: newId } })`. Farai's savings page now shows all five months under a single group (K17,000 total).

---

## [3.7.0] - 2026-05-06

### Fixed
- **Savings — member lookup broken for all groups**: `MemberSelect` was calling `onChange(member.username)` but `GroupMember` has no `username` field, so every selection sent `undefined` to the form. The backend received no member identifier, `findOne({ name: undefined })` returned null, and every savings submission returned 400 "Member not found". Fixed by changing `MemberSelect` to send `member.name` (the actual field) and match on `m.name` in the sync effect. The member email is now shown as subtext in the dropdown instead of the non-existent username. This resolved the "Failed to add savings" error in William's group and the silent failure in Chizu's group.
- **Savings — generic error hides real backend message**: `AddSavingsForm` read `err.response?.data?.message` but the backend always returns the `error` key. Any API error showed the fallback "Failed to add savings" regardless of the actual cause. Fixed to read `err.response?.data?.error` first so the real message ("Member not found", "Cannot save more than K…") is surfaced to the admin.

### Added
- **Members page — Edit button for pending members (admin only)**: PENDING GroupMember rows now show a pencil icon for admins. Clicking opens an `EditMemberDrawer` to correct the member's name or email before sending an invite. This is the prevention mechanism for migration-caused duplicate records: once the email on the old record matches the address the member will use to sign up, the Clerk webhook correctly updates the existing record on signup instead of creating a new one.
- **`scripts/mergeMembers.js`**: one-time migration script to merge legacy PENDING GroupMember records into newly-created active records for Farai Liwewe and Katongo Katwishi. Runs in dry-run mode by default (`node scripts/mergeMembers.js`) — prints a full preview of record pairs and data counts before touching anything. Commits with `DRY_RUN=false node scripts/mergeMembers.js`. Re-points all `Saving`, `Loan`, `Fine`, and `Transaction` documents from the old `_id` to the new `_id`, then soft-deletes the old record. **This script was executed in production on 2026-05-06**: Farai Liwewe (7 savings, 1 fine, 9 transactions) and Katongo Katwishi (7 savings, 1 loan, 2 fines, 11 transactions) were successfully merged. Root cause of duplicate detection: old migrated records had `isVerified` absent from the MongoDB document (not stored as `false`); the script uses `{ isVerified: { $ne: true } }` to correctly match these absent-field records.
- **`scripts/listPendingMembers.js`**: diagnostic script listing all unverified GroupMembers and their stored email values. Used to identify the real database email values when the merge script initially failed to find records. Safe to re-run at any time.
- **`mern-vb-frontend/jsconfig.json` — deprecation warnings resolved**: updated `moduleResolution` from `"node"` (aliased to the deprecated `node10` in TS 7) to `"bundler"` (correct for Vite). Removed the now-unnecessary `baseUrl` field and updated the `@/*` path alias to `./src/*` (relative path, required when `baseUrl` is absent). Added `"ignoreDeprecations": "5.0"` as belt-and-suspenders. Both IDE deprecation errors are gone.

### Verified (audit — no code change required)
- **`loanCalculator.js` — flat rate interest method**: confirmed implemented. The function signature is `calculateLoanSchedule(amount, duration, interestRate, interestMethod = 'reducing')` and the body contains a branch: flat rate uses `amount * (rate/100)` per installment, reducing balance uses `principalBalance * (rate/100)`. The Day 3 plan item is complete.
- **`loanLimitMultiplier` enforcement**: confirmed implemented in `loanController.js` line 228. At loan creation, `maxLoan = memberSavings * settings.loanLimitMultiplier` is calculated and the request is rejected with a descriptive error if the amount exceeds it. The Day 3 plan item is complete.

---

## [3.6.6] - 2026-04-30

### Fixed
- **Reports page — button colours**: replaced all hardcoded placeholder colours (`#2979FF` blue on Export Excel, `#4CAF50` green on Download PDF, `#6C63FF` purple on Generate & View Report, `orange-500` on View Fines & Penalties) with brand design system styles per UI_SPEC.md §6.7. Primary actions (Generate & View Report, View Fines & Penalties) now use `bg-brand-primary` (#C8501A) with `hover:bg-brand-hover`. Secondary actions (Export Excel, Download PDF) now use the ghost pill style — transparent background, `border-border-default`, `text-text-primary`. ReportModal pagination buttons (Previous/Next) updated from `bg-gray-200` to matching ghost pill style. All buttons are `rounded-full` (pill shape) with `transition-colors` and `disabled:opacity-50`.

---

## [3.6.5] - 2026-04-29

### Fixed
- **Sign-in/sign-up — tablet layout breakpoint**: shifted the mobile/desktop responsive breakpoint from `lg` (1024px) to `md` (768px) in `SignIn.jsx`, `SignUp.jsx`, and `index.css`. Below 768px (phones) the floating-card mobile layout renders; 768px and above (iPad Mini, iPad Air, iPad Pro, laptops, desktops) the branded two-column layout renders. The floating-card design was never intended for 660–706px card widths — at those sizes Clerk internally switches to its wider card component variant, which uses a different class hierarchy that the mobile CSS overrides could not reliably suppress. Moving to the two-column layout at 768px+ eliminates the Clerk card chrome distortion entirely without requiring any additional CSS hacks.

---

## [3.6.4] - 2026-04-29

### Fixed
- **Sign-in redirect loop on email/password accounts**: replaced deprecated `afterSignInUrl="/dashboard"` and `afterSignUpUrl="/dashboard"` props on both `<SignIn />` instances (mobile and desktop) in `SignIn.jsx` with `fallbackRedirectUrl="/dashboard"`. In Clerk v5, `afterSignInUrl` is ignored — `signInFallbackRedirectUrl` (resolved to `/sign-in` from `ClerkProvider.signInUrl`) was winning the priority contest, so after a successful password submit Clerk redirected back to `/sign-in` instead of `/dashboard`, creating an infinite reload loop. Google OAuth accounts were unaffected because OAuth uses its own callback URL rather than `fallbackRedirectUrl`.

---

## [3.6.3] - 2026-04-24

### Added
- **Sign-up page (`/sign-up`)**: built `SignUpPage.jsx` as a fully branded two-column page matching `SignInPage.jsx` pixel-for-pixel in layout and structure. Desktop shows the dark left panel (eyebrow "TRUSTED BY VILLAGE BANKS IN ZAMBIA.", same testimonial quote and WM avatar) and a white right panel with `<SignUp />`. Mobile replicates the split-background design (42% dark/58% white), orange circle accents, floating white card with sign-up copy, and testimonial row. Copy is conversion-tuned for new admin onboarding: eyebrow "FREE 15-DAY TRIAL · NO CREDIT CARD", headline "Set up your Village Bank in minutes.", subtext focused on replacing Excel. `fallbackRedirectUrl="/dashboard"` passed to both desktop and mobile `<SignUp />` instances. Identical `desktopClerkAppearance` and `mobileClerkAppearance` objects to `SignInPage.jsx` ensure consistent Clerk form styling; global `@media (max-width: 1023px)` overrides in `index.css` already apply.
- **ClerkProvider `signUpUrl` corrected**: changed from `"/sign-in"` to `"/sign-up"` in `main.jsx`. Clerk's built-in cross-links ("Don't have an account? Sign up" on sign-in, "Already have an account? Sign in" on sign-up) now route to the correct pages automatically.

---

## [3.6.2] - 2026-04-23

### Fixed
- **Mobile sign-in — Clerk branding section hidden**: replaced the non-working `.cl-footerPages` class guess with a class-name-agnostic CSS rule: `.cl-footer > * { display: none }` followed by `.cl-footer > .cl-footerAction { display: flex }`. This hides everything in the Clerk footer (including the "Secured by Clerk" badge and "Development mode" notice) while keeping the "Don't have an account? Sign up" link visible, regardless of what internal class names Clerk uses for the branding section.
- **Mobile sign-in — card shadow clipping on right edge**: narrowed the floating card from `88%` to `86%` screen width. On a 390px screen the card's right edge was only 23px from the container boundary — exactly where the 24px box-shadow blur was being hard-clipped by `overflow-x-hidden`, creating a visible grey line. The 4% reduction gives the shadow room to render cleanly on all sides.
- **Mobile sign-in — card position**: moved card `top` from `28%` to `20%` so a larger portion of the card sits in the dark brown zone, matching the reference mockup.
- **Mobile sign-in — Clerk variables corrected**: removed non-standard `shadowShimmer` and `colorShimmer` keys (not valid Clerk v5 variables); changed `colorBackground` from `'transparent'` back to `'#ffffff'` which was causing blue-grey backgrounds on Clerk's internal form surfaces.
- **Mobile sign-in — container overflow**: changed outer container from `overflow-hidden` to `overflow-x-hidden` so the card's vertical shadow renders cleanly without being clipped while still containing the decorative orange circles within the horizontal viewport.

---

## [3.6.1] - 2026-04-23

### Fixed
- **Mobile sign-in — Clerk inline card styles**: DOM inspection revealed the card background, box-shadow, border-radius, and padding were being injected as inline `element.style` by our own appearance prop object, not by Clerk's stylesheet. Removed `backgroundColor`, `boxShadow`, `border`, `borderRadius`, `padding`, `margin` from the `card` and `rootBox` entries in `mobileClerkAppearance.elements`, leaving only `{ width: '100%' }` on each. This stops our code from creating the visible nested card.
- **Mobile sign-in — Clerk internal hashed classes**: updated the `@media (max-width: 1023px)` block in `index.css` to target both stable public classes (`cl-card`, `cl-header`, `cl-footer`, `cl-main`, `cl-rootBox`) and the internal hashed classes observed in the live DOM (`cl-internal-bdl7oi`, `cl-internal-k2c9pa`, `cl-internal-1ts29zt`). `!important` rules override any remaining Clerk-injected inline styles. Removed now-redundant social button and primary button overrides from CSS (handled by the appearance prop variables).

---

## [3.6.0] - 2026-04-23

### Fixed
- **Mobile sign-in — Clerk nested card chrome (final fix)**: added global CSS overrides in `src/index.css` targeting Clerk's rendered DOM classes directly inside `@media (max-width: 1023px)`. Sets `.cl-card`, `.cl-rootBox` backgrounds to `transparent`, removes box-shadow, border, and padding. Hides `.cl-header` and `.cl-footer`. Overrides `.cl-formFieldInput` with `-webkit-appearance: none` and white background to fix Safari iOS grey input fill. Sets `.cl-formButtonPrimary` to brand orange and `.cl-socialButtonsBlockButton` to white with light border. CSS class overrides with `!important` are necessary and reliable because Clerk's appearance prop variables/elements are applied inline and can be overridden by Clerk's own stylesheet in some browser/version combinations.

---

## [3.5.9] - 2026-04-23

### Fixed
- **Mobile sign-in — nested Clerk card chrome (Chrome + Safari)**: neutralised Clerk's card background at the `variables` level (`colorBackground: 'transparent'`, `shadowShimmer: 'transparent'`, `colorShimmer: 'transparent'`) rather than only at the `elements` level. Variables are applied before Clerk renders its internal DOM, making this reliable across Chrome and Safari mobile where `elements` overrides were being ignored. Also added `colorInputBackground: '#ffffff'` and `colorInputText: '#1E1A16'` to keep input fields legible against the now-transparent card background.
- **Mobile sign-in — Safari iOS grey input background**: added a scoped `<style>` tag in `SignInPage.jsx` setting `-webkit-appearance: none` and `background-color: #ffffff !important` on email/text/password inputs to override Safari's default grey system fill.
- Desktop layout (`lg:` and above) is unchanged.

---

## [3.5.8] - 2026-04-23

### Fixed
- **Mobile sign-in card position**: moved card `top` from `25%` to `28%` so the top edge sits inside the dark brown zone and the card body straddles the brown/white boundary as intended.
- **Clerk form card chrome on mobile**: switched `mobileClerkAppearance.elements` from Tailwind className strings to CSS object syntax (`{ boxShadow: 'none', border: 'none', padding: '0', ... }`). Clerk was ignoring the className overrides and rendering its own card shell beneath the copy block. Object-style overrides suppress the nested chrome so the entire page — eyebrow, headline, subtext, and form — sits inside one seamless card.
- **Testimonial row visibility on mobile**: adjusted `bottom` from `24px` to `20px`; the outer container (`min-h-screen relative overflow-hidden`) was already correctly established as the containing block.

---

## [3.5.7] - 2026-04-23

### Changed
- **Sign-in page — responsive breakpoint**: shifted from `md` (768px) to `lg` (1024px). Large tablets in landscape (iPad Pro, etc.) now receive the full two-column desktop split-screen layout instead of the mobile view.
- **Sign-in page — mobile layout redesign** (below 1024px): replaced the single-column form with a layered full-viewport design:
  - Split background — top 42% `#1E1A16` dark brown, bottom 58% white.
  - Two decorative orange circles (`#C8501A`) positioned top-left (130×130px, opacity 0.9) and top-right (80×80px, opacity 0.5), clipped at screen edges.
  - "Chama360" wordmark anchored top-left in `#F0EDE8`.
  - Floating white card (88% wide, `border-radius: 16px`, soft shadow) straddling the colour boundary — roughly top third in the dark zone, bottom two thirds in white. Card contains the eyebrow label, headline, descriptor, and the Clerk `<SignIn />` form with brand-orange primary colour.
  - Testimonial row pinned to the bottom of the screen: William M. avatar, italic quote, attribution.
- Desktop layout (`lg` and above) is visually identical to 3.5.6 — only the breakpoint prefix changed.

---

## [3.5.6] - 2026-04-23

### Added
- **Custom branded sign-in page**: replaced the minimal Clerk `<SignIn />` wrapper with a two-column layout. Left panel (desktop only): dark `#1E1A16` background, decorative orange circles, "Chama360" wordmark, and a treasurer testimonial with avatar. Right panel: "Free 15-day trial" eyebrow, value-proposition headline, descriptor copy, and the Clerk form styled with brand orange (`#C8501A`) as the primary colour, no card chrome, and `font-family: inherit` (DM Sans).
- **`ClerkProvider` redirect props**: added `signInUrl="/sign-in"`, `signUpUrl="/sign-in"`, and `afterSignOutUrl="/sign-in"` to the provider in `main.jsx`. Ensures Clerk-initiated sign-outs (session expiry, etc.) redirect to `/sign-in` rather than `accounts.clerk.com`.

### Changed
- `src/pages/SignIn.jsx`: full rewrite — two-column branded layout replacing the centred wrapper. Default export name (`SignInPage`) and routing props unchanged.
- `src/main.jsx`: `<ClerkProvider>` receives three additional URL props; no other changes.

---

## [3.5.5] - 2026-04-23

### Added
- **Settings page — Group Profile edit**: admin users now see a functional Edit button on the Group Profile card. Clicking opens a slideover drawer (`GroupProfileDrawer`) pre-populated with current values. Fields: Group Name (required, max 60 chars), Meeting Day (Mon–Sun or Not set), Cycle Length (6 or 12 months only). Currency remains read-only. On save, PUTs to the existing `PUT /api/group-settings` route; displayed values update immediately without a page reload. Non-admin roles see no Edit button.
- **Settings page — Financial Rules edit**: same pattern for the Financial Rules card (`FinancialRulesDrawer`). Fields: Interest Rate (1–50%), Interest Method (Flat Rate / Reducing Balance), Loan Limit Multiplier (1–10×), Profit Sharing Method (Proportional / Equal split). Client-side validation matches schema constraints before submitting.
- Both drawers use the existing `SlideoverDrawer`, `sonner` toast, and `PUT /api/group-settings` — no new backend routes or utilities added.

### Changed
- **`SectionCard` in `Settings.jsx`**: refactored to accept an optional `onEdit` prop. The Edit button renders only when `onEdit` is provided, removing the previously non-functional dead Edit button from the Fine Rules card as a side effect.

---

## [3.5.4] - 2026-04-23

### Fixed
- **Clerk load failure no longer hangs the app**: added `onLoadError` handler to `ClerkProvider` and a missing-key guard in `main.jsx`. If Clerk's JS times out (e.g. CDN unreachable, invalid key, or domain not authorised in the Clerk dashboard), the app now shows a descriptive error screen with a Retry button instead of an infinite loading spinner.

---

## [3.5.3] - 2026-04-23

### Added
- **`isVerified` field on `GroupMember`**: tracks whether a member has signed up through Clerk. `true` = has a Clerk account; `false` = legacy/manually-added record awaiting signup. Backfilled on all 22 existing records based on presence of `clerkUserId`.
- **"Pending" badge on Members page**: admin, treasurer, and loan_officer roles now see an amber "Pending" badge next to the name of any member who has not yet created a Clerk account. Regular members see no badge.
- **Re-invite support for unverified members**: `POST /api/invites/email` now allows re-inviting members whose `isVerified` is `false`. Previously any existing GroupMember record blocked the invite with a 409. Verified members are still blocked.
- **Webhook links legacy records on signup**: `user.created` webhook now detects an existing unverified record for the same email+group and updates it (`clerkUserId`, `isVerified: true`) instead of creating a duplicate. New signups with no legacy record still create a fresh GroupMember as before.

### Fixed
- **Role and Clerk ID mismatch for William**: William's GroupMember record carried the dev-environment Clerk ID and was set to `loan_officer`. Fixed via `scripts/fixRolesSession1.js`: updated `clerkUserId` to the production ID, promoted role to `admin`, and set `Group.clerkAdminId` to the correct production value.
- **`admin@vb.com` placeholder GroupMember removed**: the seed account that held the `admin` role in William's group has been hard-deleted from production.

---

## [3.5.2] - 2026-04-23

### Fixed
- **`requireRole` middleware now accepts an array of roles**: previously only matched a single role string. Super admins now bypass the role check entirely. No existing single-role usages are affected.
- **`GET /api/users` accessible to treasurer and loan_officer**: was restricted to `admin` only, so treasurer and loan_officer got a 403 when the Members page loaded. Updated to allow `['admin', 'treasurer', 'loan_officer']`.

---

## [3.5.1] - 2026-04-22

### Fixed
- **Members page showing 0 active members**: `MembersPage` was fetching `GET /api/invites` (the legacy InviteToken list) instead of `GET /api/users` (the GroupMember list). Active members created via the webhook-based email invite flow were never shown. Fixed by pointing the members fetch to the correct `/users` endpoint.
- **"Begin New Cycle" banner visible to members**: The banner was rendered with `isVisible={true}` hardcoded, so all roles — including read-only members — saw the cycle management prompt. Now only shown to `admin`, `treasurer`, and `loan_officer` roles.

---

## [3.5.0] - 2026-04-21

### Fixed
- **Member invite 404 on chama360.nxhub.online**: clicking the invite email link returned a bare nginx 404 because the Coolify static deployment was not configured for SPA routing. Fix: enabled the "Is it a SPA?" toggle in Coolify (adds `try_files $uri $uri/ /index.html` to nginx) and added `public/_redirects` (`/* /index.html 200`) as a belt-and-suspenders fallback copied into `dist/` at build time.

### Fixed (PWA)
- **PWA manifest app name**: was still "Village Banking App" / "VB App" — updated to "Chama360" throughout.
- **PWA manifest icon paths**: manifest referenced `icon-192x192.png` / `icon-512x512.png` which do not exist; corrected to the SVG files that are actually present (`image/svg+xml`, `.svg` paths). Separate `any` and `maskable` entries added for the 512×512 icon per the W3C manifest spec.
- **PWA theme and background colors**: were hardcoded to `#2979FF` (old blue). Updated to `#C8501A` (brand orange) for `theme_color` and `#F0EDE8` (brand warm beige) for `background_color`.
- **Workbox API cache URL**: `urlPattern` was a placeholder (`your-api-domain.com`) so API responses were never cached. Now derived from `VITE_API_URL` at build time via `loadEnv`, so the correct origin is baked into the service worker in each environment.
- **PWA SPA routing for installed app**: added `navigateFallback: '/index.html'` and `navigateFallbackDenylist: [/^\/api\//]` to the Workbox config. Without this, navigating to any route other than `/` inside the installed PWA would fail when the service worker intercepted the request.
- **PWA asset precaching**: added `includeAssets: ['favicon.svg', 'favicon.ico']` so the favicon is included in the Workbox precache manifest.

---

## [3.4.0] - 2026-04-19

### Added
- **Platform Admin (Super Admin) mode**: super admins now have a dedicated "Platform Admin" UI accessible via the avatar dropdown ("Switch to Platform Admin"). A separate sidebar, mobile bottom nav, and route namespace (`/admin/*`) keep the admin view completely separate from the group view.
  - `/admin` — Overview dashboard with stat cards (total groups, active trials, paid groups, expiring this week, MRR estimate) and recent audit activity.
  - `/admin/groups` — Full groups list with search, status filter pills (Trial / Paid / Expired / Suspended / Deleted), desktop table + mobile cards, and quick actions (Billing, Suspend, Delete, Restore).
  - `/admin/groups/:id` — Group detail with six tabs: Overview, Members, Settings, Billing, Danger Zone, Activity.
  - `/admin/super-admins` — Manage super admin access; invite by email, revoke, view pending invites.
  - `/admin/audit` — Paginated audit log with group/actor filters and metadata expansion.
  - `/admin/accept-invite` — Token-based super admin promotion flow.
- **Soft delete + suspend for groups**: groups can be suspended (with reason) or soft-deleted (`deletedAt`). Suspended/deleted groups return `GROUP_SUSPENDED` / `GROUP_DELETED` 403 to regular members. Restore available via admin UI.
- **Soft delete for group members**: members can be removed (`deletedAt`) by super admins without destroying data. Restore available.
- **Admin audit log**: every state-changing admin action (group update, billing activate, member remove, super admin revoke, etc.) is written to `AdminAuditLog` with actor, action, target, and before/after metadata snapshot.
- **Super admin invite flow**: super admins can invite others by email via Resend. One-time-use token, 48h expiry, same pattern as `InviteToken`.
- **Billing management**: activate/extend paid status with plan select (Starter ZMW 150 / Standard ZMW 250), duration in months, or custom `paidUntil` date. Extend policy: `max(today, existing paidUntil) + duration`. Mark-unpaid action also available.
- **Group settings editing**: super admins can edit any group's `GroupSettings` (interest rate, method, fine rules, savings rules, profit sharing) directly from the admin UI.
- **Group creation**: super admins can create groups manually (name, admin name/email, trial days) from the admin UI with default settings seeded automatically.
- **`TypedConfirmationModal`**: reusable confirmation modal requiring the user to type a specific word before a destructive action is enabled. Used for group delete and member remove.
- **`BillingActivationDrawer`**: slideover drawer for activating/extending billing with live `paidUntil` preview.
- **New backend models**: `SuperAdminInvite`, `AdminAuditLog`.
- **`requireSuperAdmin` middleware**: gates all `/api/admin/*` routes; attaches `req.superAdmin` for downstream use.
- **New favicon and PWA icons**: replaced the legacy blue bank-building icon with a modern orange Chama360 "C" mark on a gradient rounded square, consistent with the brand palette across `favicon.svg`, `icon-192x192.svg`, and `icon-512x512.svg`.

### Fixed
- **Member invite emails not sending**: `onboarding@resend.dev` is Resend's shared test sender and only delivers to the Resend account owner. Switched all email senders to `noreply@mynexusgroup.com` (the verified Resend domain). `RESEND_FROM_EMAIL` env var overrides the default in all controllers. Email failure now returns a 201 with `warning` + `signUpUrl` instead of a 500, so the admin receives the sign-up link to share manually.
- **`resolveGroup` middleware**: now checks `revokedAt: null` on the `SuperAdmin` lookup so revoked super admins cannot pass through as regular members. Also rejects requests from members of deleted or suspended groups before hitting any controller.
- **`GroupMember` queries**: added `deletedAt: null` filter to `userController.getUsers` and `thresholdController` member lookups so soft-deleted members are excluded from group-facing endpoints.

### Added (backend scripts)
- `scripts/testResend.js`: runs a live Resend send from the Coolify terminal; prints the exact error with actionable fix hints.
- `POST /api/admin/test-email?to=email`: super-admin HTTP endpoint for the same diagnostic without needing terminal access.

---

## [3.2.0] - 2026-04-18

### Added
- **Operations page** (`/operations`): dedicated page accessible from the desktop sidebar for admin, treasurer, and loan_officer roles. Cards are grouped into three sections — Payments, Fines, and Administration — and only cards the current user has permission to use are shown.
  - Payments: Record Loan Repayment, Record Payout
  - Fines: Issue Fine / Penalty, Record Fine Payment, View & Manage Fines
  - Administration: Manage Bank Balance (admin/treasurer), Begin New Cycle (admin only), Edit Savings Entry
- **Operations in desktop sidebar**: "Operations" nav item (Zap icon) added between Reports and Settings, hidden from member role.
- **Mobile action sheet expanded**: added Record Payout and Begin New Cycle to the `+` action sheet; each item is now filtered by its own role list rather than a blanket `canAccessOperations` check, so treasurer no longer sees admin-only items.

### Fixed
- **Modal UI restyle**: `ManagePaymentModal`, `AddFineModal`, `ManageBankBalanceModal`, and `BeginNewCycleModal` were using old hardcoded Tailwind colours (blue-600, red-600, green-600, amber-50, etc.) that did not match the v3.1.0 design system. All four modals now use brand-primary buttons, spec-compliant inputs (border-border-default, rounded-md, focus:ring-brand-primary), uppercase tracking labels, and status-correct alert colours from UI_SPEC.md.
- **ManagePaymentModal tab style**: payment type tabs (Loan Payment / Payout / Fine Payment) replaced with pill-style toggle using brand-primary active state instead of coloured background per tab.
- **BeginNewCycleModal alert colours**: warning box now uses status-overdue palette, info box uses brand-light/brand-primary, caution box uses amber spec colours. Spinner and success state updated to match.
- **ManagePaymentModal `initialType` prop**: modal now accepts an `initialType` prop so opening it from the Operations page pre-selects the correct tab (repayment, payout, or fine) without requiring the user to switch manually.

---

## [3.1.5] - 2026-04-14

### Fixed
- **Frontend env var**: `VITE_API_URL` in the Coolify frontend service was set to `https://api.chama360.nxhub.online` (missing the `/api` suffix). All API calls were hitting `https://api.chama360.nxhub.online/savings/dashboard` etc. — 404s because Express mounts all routes under `/api/`. The `auth/me` call failed silently (non-NO_GROUP error), so `trialActive` stayed at its React initial value of `true` and the dashboard showed "Failed to load dashboard stats". Fix: set `VITE_API_URL=https://api.chama360.nxhub.online/api` in Coolify frontend env vars and redeploy the frontend to rebuild the bundle with the corrected value.

---

## [3.1.4] - 2026-04-14

### Fixed
- `controllers/billingController.js`: same lazy-init Resend fix as inviteController. `new Resend()` was at module level (line 6); moved inside `requestUpgrade` function body inside the `if (RESEND_API_KEY && ADMIN_EMAIL)` guard. An empty or absent `RESEND_API_KEY` previously crashed the server on startup since `billingRoutes` is required synchronously in `server.js`.

### Added
- `scripts/diagnoseProd.js` (new): production DB health-check script. Verifies SuperAdmin record, GroupMember record, and Group document for a given Clerk user ID. Shows exact fix commands if any record is missing or misconfigured. Run with `CLERK_USER_ID=user_xxx node scripts/diagnoseProd.js` via Coolify terminal.

---

## [3.1.3] - 2026-04-14

### Fixed
- `controllers/inviteController.js`: moved `new Resend()` from module-level initialisation into the `inviteByEmail` function body. Previously, a missing `RESEND_API_KEY` env var caused the constructor to throw at require-time, crashing the server on every startup before it could bind to a port.

---

## [3.1.2] - 2026-04-14 — Production Deployment

### Deployed
- Backend deployed to Coolify at `https://api.chama360.nxhub.online` (Node.js / Express, nixpacks build)
- Frontend deployed to Coolify at `https://chama360.nxhub.online` (Vite static build served via Caddy)
- Database: MongoDB Atlas (production cluster)
- Auth: Clerk (production keys — dev keys retired)
- Deployment platform: Coolify (self-hosted, `main` branch, commit `079bbacc`)

---

## [3.1.2] - 2026-04-12

### Fixed
- `components/TrialBanner.jsx`: added `isSuperAdmin` check to the early-return guard. Previously setting `trialActive(false)` for super admins (v3.1.1 fix) caused the top trial banner to render for them — since the banner shows when `trialActive === false`. Super admins now bypass both the sidebar trial card and the top banner.

---

## [3.1.1] - 2026-04-12

### Fixed

**Trial banner showing for super admin**
- `store/auth.jsx`: super admin branch in both `useEffect` and `refreshMembership` now calls `setTrialActive(false)`. Previously `trialActive` was never set in the super admin path, so it stayed at its initial value of `true`, causing the trial card to appear in the sidebar.
- `components/layout/DesktopSidebar.jsx`: added `!isSuperAdmin` guard to the trial card render condition as belt-and-suspenders.

**Member invite email not sending**
- Root cause: the app runs on Clerk development keys. Clerk's invitation API (`POST /v1/invitations`) creates the invite record (explaining why it appeared in Pending Invites) but does not dispatch real emails in dev mode — they only appear in the Clerk dashboard.
- `controllers/inviteController.js`: removed the Clerk invitation API call entirely. Invite emails are now sent directly via Resend (already installed and confirmed working). Email includes the invitee's name, group name, role, a "Create Your Account" button linking to `/sign-up`, and a reminder to use the same email address so the webhook auto-adds them to the group. The `PendingInvite` record is now created before the email send (not after), so the DB record exists even if Resend fails. Added `require('resend')` and `require('../models/Group')` to the controller.

---

## [3.1.0] - 2026-04-10

### Added
- `mern_vb_backend/scripts/activateGroup.js` (new): Configurable script to activate any group from trial to paid. Edit the three constants at the top (`GROUP_SLUG`, `PLAN_NAME`, `DURATION_MONTHS`), then run `node scripts/activateGroup.js`. Calculates `paidUntil` as today + duration, sets `isPaid: true` and `trialExpiresAt: 2099-12-31`. Outputs a clear success block with group name, plan, duration, and active-until date — or `❌ Error` with the reason if the slug is not found.

### Fixed

**Reports page — 401 Unauthorized on all non-PDF actions**
- Root cause: `downloadExcelReport()` in `Reports.jsx` and `fetchAvailableCycles()` in `ReportSelectionModal.jsx` used raw `fetch()` with `localStorage.getItem('token')`. Under Clerk auth that token is always `null`, so every request was rejected. Axios calls worked because the global interceptor in `auth.jsx` auto-attaches fresh Clerk tokens; `fetch()` bypasses the interceptor entirely.
- `Reports.jsx`: replaced `fetch()` in `downloadExcelReport()` with `axios.get(endpoint, { responseType: 'blob' })`. Replaced `fetch()` in `handleCycleSelected()` with `axios.get(url)`. Removed all stale `localStorage.getItem('token')` lines from the three PDF generator functions.
- `ReportSelectionModal.jsx`: replaced `fetch()` in `fetchAvailableCycles()` with `axios.get()`. Added `import axios from 'axios'`. Removed `localStorage.getItem('token')` line. Excel exports, in-app report views, and cycle loading now work correctly.

**ReportSelectionModal — UI spec alignment**
- Restyled from blue/gray palette to full UI spec: `bg-surface-card rounded-xl` container, `text-text-primary`/`text-text-secondary` text, `border-border-default` inputs with `focus:ring-brand-primary`, rounded-full Cancel and Generate buttons using spec colours, `text-status-overdue-text` error state. Close button replaced `×` text with lucide `X` icon using spec ghost button style.

**FinesModal — UI spec alignment**
- Status badges: replaced `rounded` with `rounded-full`, standardised padding to `px-3 py-1`, added `font-semibold uppercase tracking-[0.06em]`. Colour mapping: `Unpaid` → PENDING colours (`#FFF0E0`/`#B85A00`), `Paid` → PAID colours (`#E8F5E8`/`#2D7A2D`), `Cancelled` → INACTIVE colours (`bg-surface-page text-text-secondary`).
- Table header: removed `bg-gray-100 text-gray-700` background. Headers now use `text-xs font-medium uppercase tracking-wider text-text-secondary` with only a bottom border.
- Table rows: removed `hover:bg-gray-50`. Row dividers use `border-border-default`.
- "Reason" column: removed `truncate` — text now wraps within `max-w-xs`. `title` tooltip retained for long values.
- Action buttons: Edit and Void now use ghost style (`w-8 h-8 rounded-md text-text-secondary hover:bg-surface-page`). Delete uses destructive style (`text-status-overdue-text hover:bg-status-overdue-bg`).
- Edit Fine sub-dialog: labels use spec uppercase style, inputs use `border-border-default rounded-xl` style, Save uses `bg-brand-primary rounded-full`, Cancel uses ghost rounded-full.
- Void Fine sub-dialog: warning text uses `#B85A00`, Void button uses `bg-status-overdue-bg text-status-overdue-text` destructive style.
- Delete Fine sub-dialog: same destructive button style, spec text colours throughout.

### Scripts
- Ran `node scripts/markWilliamPaid.js` — William's group `paidUntil` set to 2099, trial banner removed.

---

## [3.0.0] - 2026-04-10

### Added — Night 2 Sprint: Member Invites, Upgrade/Billing Flow, Webhook

**Backend — Member Invites via Clerk Email**
- `models/PendingInvite.js` (new): Tracks email-based Clerk invitations. Schema includes `email`, `groupId`, `role`, `invitedBy` (clerkUserId), `name`, `clerkInvitationId`, and `expiresAt` (7-day TTL). MongoDB TTL index auto-deletes expired records. Unique compound index on `email + groupId` prevents duplicate pending invites.
- `controllers/inviteController.js`: Added `inviteByEmail` — validates role permissions, checks for duplicate pending invite and existing membership, calls Clerk Invitation API to send sign-up email with `groupId/role/name` in `public_metadata`, then stores a `PendingInvite` record. Added `getPendingInvites` — returns non-expired pending invites for the current group.
- `routes/invites.js`: Added `POST /api/invites/email` and `GET /api/invites/pending` (both require `verifyToken` + `resolveGroup`).

**Backend — Clerk Webhook Handler**
- `routes/webhookRoutes.js` (new): Handles `POST /api/webhooks/clerk`. Verifies the svix signature using `CLERK_WEBHOOK_SECRET`. On `user.created` event: looks up a `PendingInvite` by the new user's email, creates a `GroupMember` with the role/name from the invite, then deletes the invite. Webhook errors are logged but do not fail the response (Clerk will retry).
- `server.js`: Webhook route registered **before** `express.json()` middleware — required for svix raw-body signature verification. `POST /api/billing` also added.
- Dependencies added: `svix` (webhook signature verification), `resend` (transactional email).

**Backend — Billing / Upgrade Request**
- `controllers/billingController.js` (new): `requestUpgrade` looks up the requesting user's group membership and group name, then fires a Telegram message (always) and a Resend email (if `RESEND_API_KEY` + `ADMIN_EMAIL` are set) with the plan name, price, admin contact, and a reminder to set `isPaid + paidUntil` in Atlas. Gracefully skips email if env vars are absent.
- `routes/billingRoutes.js` (new): `POST /api/billing/request` (requires `verifyToken`).
- `config/paymentDetails.js` (new): Airtel Money, MTN MoMo, Access Bank, and WhatsApp contact details config. Fill before deploy.

**Backend — Group model + trial expiry**
- `models/Group.js`: Added `paidUntil: Date` (default `null`). Supports subscription expiry tracking alongside the existing boolean `isPaid`.
- `middleware/checkTrial.js`: Updated paid-group bypass logic. Three cases: `isPaid + paidUntil: null` → full access (backwards-compatible with existing paid groups); `isPaid + paidUntil: future` → full access; `isPaid + paidUntil: past` → subscription lapsed, falls through to trial/read-only logic.
- `scripts/markWilliamPaid.js`: Now also sets `paidUntil: 2099-01-01` when marking William's group as paid.

**Frontend — Members page**
- `pages/MembersPage.jsx` (new): Replaces legacy `Users.jsx` on the `/members` route. Displays active group members as a list with initials avatars (colour-keyed by first letter per UI Spec §2.3), member name, email, and role badge. Staff roles (admin/treasurer/loan_officer) see a "+ Invite Member" pill button top-right. Clicking opens `SlideoverDrawer` with an invite form (Full Name, Email, Role select). Submit calls `POST /api/invites/email`; success closes drawer + shows toast; errors display inline without closing. Below the member list: "Pending Invites" section (fetched from `GET /api/invites/pending`) shows email, role badge, and amber "Pending" badge.
- `App.jsx`: `/members` route now renders `MembersPage` instead of `Users`. Role guard widened from `['admin']` to `['admin', 'treasurer', 'loan_officer']`.

**Frontend — Upgrade / Pricing page**
- `pages/UpgradePage.jsx` (new): Three-state page — plan selection → subscription form → confirmation screen.
  - Plan selection: two cards (Starter ZMW 150, Standard ZMW 250 recommended) with feature lists and Subscribe buttons. Standard card has `border-2 border-brand-primary` highlight and "Recommended" badge.
  - Subscription form: pre-fills name (from group membership) and email (from Clerk, read-only); phone number field required. Submits to `POST /api/billing/request`.
  - Confirmation screen: checkmark icon, thank-you message, full payment instructions box (Airtel Money, MTN MoMo, Access Bank details), reference line (`groupName — planName`), WhatsApp link opens in new tab (`target="_blank" rel="noopener noreferrer"`).
  - Group name pulled from `user?.groupName` (set in auth context via `/auth/me`).
- `App.jsx`: `/upgrade` route added as a protected route.

**Frontend — Upgrade button wiring**
- `components/TrialBanner.jsx`: "Upgrade Now" button added (was just a text banner). Navigates to `/upgrade` via `useNavigate`.
- `components/layout/DesktopSidebar.jsx`: Sidebar trial card "Upgrade" button wired to `navigate('/upgrade')`.
- `pages/Settings.jsx`: Both "Upgrade" (trial-active state) and "Upgrade Now" (trial-expired state) buttons wired to `navigate('/upgrade')`.

### Fixed
- `pages/UpgradePage.jsx`: Confirmation screen reference line now shows the actual group name (`user?.groupName`) instead of the placeholder "My Group".
- `pages/UpgradePage.jsx`: WhatsApp link opens in a new tab so the user stays logged in to the web app.

---

## [2.9.0] - 2026-04-10

### Added — UI Overhaul Night 3: Onboarding/Welcome Polish + Settings Data Fix

**Backend — data persistence fixes**
- `GroupSettings.js` model: added `meetingDay` (String, nullable) and `lateFineType` (String enum `['fixed', 'percentage']`, default `'fixed'`) fields. Both have safe defaults so existing documents are unaffected.
- `groupController.createGroup`: now persists `meetingDay` and `lateFineType` from the onboarding form into the `GroupSettings` document. Previously both fields were received in `req.body` but silently discarded.
- `groupSettingsController.updateGroupSettings`: added `meetingDay` and `lateFineType` to the allowlist so they can be edited via the Settings page in future.
- `authController.me`: `/auth/me` response now includes `groupName: group?.name`. The `Group` document was already being fetched for trial status; this adds the name at no extra DB cost. Makes `user.groupName` available anywhere `useAuth()` is consumed.

### Changed

**Frontend — Settings page data fetching**
- `Settings.jsx`: replaced all hardcoded `null` / `"6 months"` / `"Reducing Balance"` placeholder values with a live fetch to `GET /api/group-settings` on mount. Displays a "Loading settings..." state while fetching. Field mappings: `groupName`, `meetingDay`, `cycleLengthMonths` (`"{n} months"`), `interestRate` (`"{n}%"`), `interestMethod` (human-readable), `loanLimitMultiplier` (`"{n}× savings"`), `profitSharingMethod` (human-readable), `overdueFineAmount` (`"K{n}"`), `lateFineType` (human-readable). Currency stays hardcoded `"ZMW (Zambian Kwacha)"`. All fields fall back to `"—"` if null/missing.

**Frontend — TopBar group label**
- `TopBar.jsx`: replaced `"{firstName}'s Group"` (derived from Clerk user's full name) with `user?.groupName` from the auth context. Shows the actual group name created during onboarding. Falls back to `"My Group"` if not yet loaded.

**Frontend — Welcome page reskin**
- `Welcome.jsx`: full colour system migration from the old blue palette to Night 1/2 design tokens. `bg-gradient-to-b from-blue-50 to-white` → `bg-surface-page`. All CTA buttons: `bg-blue-600` → `bg-brand-primary`, `rounded-xl` → `rounded-full` (spec pill). Feature cards: `bg-white border-gray-100` → `bg-surface-card border-border-default`. Pricing — Starter card: `bg-white border-gray-200` → `bg-surface-card border-border-default`, badge `text-blue-600` → `text-brand-primary`. Pricing — Standard card: `bg-blue-600 text-white` → `bg-surface-dark text-white` (dark hero). All `text-gray-*` classes replaced with spec tokens (`text-text-primary`, `text-text-secondary`, `text-text-muted`).

**Frontend — Onboarding wizard reskin**
- `Onboarding.jsx`: full spec reskin across all 4 steps and the success screen. No logic changes — only styling.
  - Outer wrapper: `bg-background` → `bg-surface-page`.
  - Card: `bg-white rounded-xl shadow` → `bg-surface-card rounded-xl`.
  - Logo circle added at card top (spec §9.2): 48px circle `bg-brand-primary` with white "C".
  - Static heading restructured: "Setup Your Chama" (h1) + "Step {n} of 4: {label}" (subtitle) replace the old per-step `<h2>` headings. Step labels updated to spec (Group Details / Lending Rules / Fine Rules / Confirm & Launch).
  - Step indicator pills (spec §6.12): active pill `w-8 bg-brand-primary`, inactive `w-6 bg-border-default`, `gap-1.5`. Previously all pills were equal `flex-1 bg-blue-600 / bg-gray-200`.
  - Input and select fields: `border rounded-lg px-3 py-2 text-sm focus:ring-blue-500` → `h-12 border border-border-default rounded-md px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none`.
  - Labels: `text-sm font-medium text-gray-700` → `text-xs font-medium uppercase tracking-widest text-text-secondary`.
  - Help text: `text-xs text-gray-500` → `text-xs text-text-muted`.
  - Primary buttons (Next / Create Group / Go to Dashboard): `bg-blue-600 hover:bg-blue-700 rounded-lg` → `bg-brand-primary hover:bg-brand-hover rounded-md font-semibold py-3`.
  - Back buttons: `border rounded-lg text-gray-600 hover:bg-gray-50` → `border border-border-default rounded-md text-text-secondary hover:bg-surface-page`.
  - Step 4 summary box: `bg-gray-50` → `bg-surface-page`, `text-gray-700` → `text-text-primary`.
  - Error text: `text-red-600` → `text-status-overdue-text`.

---

## [2.8.0] - 2026-04-10

### Added — UI Overhaul Night 2: Forms, Drawers & Colour Polish

**New components**
- `SlideoverDrawer.jsx` (`src/components/ui/`): Reusable drawer component. Slides in from the right on desktop (fixed 420px width, full height, left border). Slides up from the bottom on mobile (90vh, rounded top corners). Backdrop click and ESC key close it. Body scroll is locked while open. Accepts `title`, `footer` (submit button slot), and `children` props. Footer includes a "Cancel" text link below the primary action.
- `MemberSelect.jsx` (`src/components/ui/`): Searchable member picker. Fetches `GET /api/users` once on mount. Filters by name or username (case-insensitive). Dropdown shows avatar (initials, AVATAR_COLORS), full name, and role badge per member. On select: avatar appears inside the input, X button clears. Calls `onChange(member.username)` to stay compatible with existing form fields. Role badge colours match spec (admin → brand orange, treasurer → blue, loan_officer → green, member → grey).

**New routes/access**
- "View Fines & Penalties" added as 6th item in the AppShell Action Sheet, opening `FinesModal`.

### Changed

**Forms**
- `AddLoanForm.jsx`: Replaced raw username text input with `MemberSelect`. Applied spec field styles (uppercase label + 48px bordered input, `focus:border-brand-primary`). Form is now headless — no wrapper card, no title, no inline submit button. Submit is triggered via `form="add-loan-form"` on the SlideoverDrawer footer button. Error/loading shown as inline text.
- `AddSavingsForm.jsx`: Same changes as `AddLoanForm`. Form ID `"add-savings-form"`.

**Pages**
- `Loans.jsx`: Removed inline `AddLoanForm` side column and the `flex-col lg:flex-row` split layout. List is now full-width. Page header has title left + "+ Add Loan" primary pill button right (role-gated). `SlideoverDrawer` mounts at bottom of the component, opens on button click, closes and refreshes list on success. Loan status badges converted to spec pill style (`bg-status-paid-bg/text` and `bg-status-pending-bg/text`). Action buttons (Edit, Delete, Details) restyled to ghost rounded-full pills. Reverse/Delete confirmation dialogs use spec button colours.
- `Savings.jsx`: Same restructure as `Loans.jsx`. Inline `AddSavingsForm` side column removed. "+ Record Savings" button in page header. `SlideoverDrawer` wraps the form. Savings amounts display in `text-amount-positive`. Entry rows use `border-border-default` instead of `bg-gray-50 shadow`.
- `Dashboard.jsx`: Removed `AdminActions` quick-link grid (Add Loan / Add Savings / View Reports buttons) — redundant with the new nav and action sheet. Removed unused imports (`Card`, `Button`, `Link`, `FaPlus`, `FaPiggyBank`, `FaFileAlt`, `FaGavel`). Layout simplified to: NewCycleBanner → DashboardStatsCard.

**Stat cards & balance**
- `DashboardStatsCard.jsx`: Replaced 6-card rainbow colour system with spec unified layout. Bank Balance is now a full-width dark hero card (`bg-surface-dark`, white text, `text-4xl font-bold`). Five remaining stats (Total Saved, Total Loaned, Interest (Loans), Interest (Savings), Total Fines) are white cards in a 2-col (mobile) / 3-col (desktop) grid — no coloured borders, neutral `text-text-secondary` icons, `text-text-primary` values. Switched from react-icons to lucide-react.
- `BankBalanceCard.jsx`: Restyled to match the dark hero card pattern (`bg-surface-dark`, white balance text, `text-text-on-dark-muted` label). Removed `text-[#2979FF]` brand blue.

**Action Sheet**
- `AppShell.jsx`: "Add Loan" and "Add Savings" now navigate to `/loans` and `/savings` respectively (drawers live on those pages). Added `useNavigate` import. Added "View Fines & Penalties" as 6th action item.

### Fixed
- `InstallPWAButton.jsx`: Renamed `aria-label` on the dismiss button from `"Dismiss install banner"` to `"Dismiss"` — the word "install" in the old label caused `findByRole('button', { name: /Install/i })` to match two elements, breaking the test.

### Tests
- `DashboardStatsCard.test.js`: Updated label assertion from `/Bank Balance/i` to `/Total Group Balance/i` to match the new hero card label. Removed the stale `screen.debug()` call and commented-out interest assertions.
- All 4 tests now passing (previously 3 passing, 1 pre-existing failure).

---

## [2.7.0] - 2026-04-10

### Added — UI Overhaul Night 1: Nav System + Settings Scaffold

**New components**
- `DesktopSidebar.jsx`: Fixed 240px left sidebar (≥768px only). Logo mark, 6 nav items (Dashboard, Members, Savings, Loans, Reports, Settings), active state (`bg-brand-light` + `text-brand-primary`), hover state, trial status card at bottom.
- `MobileBottomNav.jsx`: Pill-shaped floating bottom nav (`bottom-3 left-3 right-3`, `rounded-xl`, `bg-surface-dark`). 5 items — Dashboard, Members, + (Action Sheet trigger), Reports, Settings. Active item uses `bg-brand-primary` rounded square. + button elevated 8px above bar.
- `TopBar.jsx`: Fixed header (`h-16`), `md:left-60` offset on desktop. Group name left, user avatar right with initials colour-coded via `AVATAR_COLORS` table from spec. Dropdown: Account Settings (→ `/settings`), Sign Out (via Clerk).
- `AppShell.jsx`: New shell wrapper replacing `Layout` in App.jsx. Composes DesktopSidebar + TopBar + MobileBottomNav + TrialBanner + children. Holds all modal state previously in Navbar (BankBalance, Payment, Fine, Fines, ChangePassword, NewCycle). Includes Action Sheet bottom sheet for the + button.
- `NewCycleBanner.jsx`: Dashboard-only banner component. Renders when `isVisible` prop is true. Calendar icon + cycle-due message + "Begin New Cycle" primary pill button. Wired to `BeginNewCycleModal` in Dashboard.
- `pages/Settings.jsx`: `/settings` route — 6 section cards (Group Profile, Financial Rules, Fine Rules, Member Roles, Billing, Danger Zone). Display mode only; each card has a no-op Edit button (editing is a future sprint). Danger Zone card uses destructive colour treatment.

**New routes**
- `/settings` — Settings page (all authenticated users)
- `/members` — Points to Users page (admin only, stub until Members page is built)

**Design system**
- `index.css`: 25 new Tailwind v4 color tokens added to `@theme inline` (`brand-*`, `surface-*`, `text-*`, `status-*`, `border-*`, `trial-*`, `amount-positive`). Font tokens `--font-sans` (DM Sans) and `--font-mono` (DM Mono). Radius values updated to spec (8/12/16/20px).
- `index.html`: DM Sans + DM Mono loaded from Google Fonts. Title updated to "Chama360".

### Changed
- `Layout` in `App.jsx` replaced by `AppShell` — old `Navbar` + `TrialBanner` + `<main>` wrapper consolidated into single shell component.
- `Dashboard.jsx`: `NewCycleBanner` rendered at top of page content, `BeginNewCycleModal` trigger moved here from the old Operations dropdown.
- `body` now applies `bg-surface-page text-text-primary font-sans` — warm off-white (#F0EDE8) page background across all authenticated pages.

### Removed
- Old horizontal sticky `Navbar.jsx` (Operations dropdown, Settings dropdown, inline logout button). All operational actions migrated to AppShell's Action Sheet. Sign Out migrated to TopBar dropdown.

---

## [2.6.0] - 2026-04-09

### Added
- Promotional holding page (`/welcome`): new users see app name, value prop, feature cards, pricing (ZMW 150 Starter / ZMW 250 Standard), and "Start my 15-day free trial" CTA before reaching the onboarding wizard
- `OnboardingRoute` guard: `/onboarding` only accessible after clicking the CTA (checks `sessionStorage.trialAccepted`); direct URL access redirects to `/welcome`
- User indicator in Navbar: initials avatar (blue circle) + first name displayed to the left of Logout on all authenticated pages

### Fixed
- `resolveGroup` middleware was using `req.auth?.userId` (always `undefined` on Clerk's callable auth object) instead of `getAuth(req)` — root cause of all 401 errors on group-scoped API routes after authentication
- Super admin who is also a group member (William) now gets both `isSuperAdmin: true` AND full group scoping resolved, so they see their own group data instead of 500 errors
- Zombie Jest test process from a previous test run was holding port 5000 with stale 2-day-old code, causing 401s and 404 on diagnostic endpoint — killed and replaced with correct nodemon process
- `OnboardingRoute` converted from inline JSX expression to a proper component function so `sessionStorage` is read at render time (not element-creation time), fixing the CTA button doing nothing

### Changed
- `ProtectedRoute` redirects `needsOnboarding` users to `/welcome` instead of directly to `/onboarding`

---

## [2.5.0] - 2026-04-09

### Added
- Free trial system: `Group` model gains `trialExpiresAt` (15 days) and `isPaid` fields
- `checkTrial` middleware: blocks write operations (POST/PUT/DELETE) for expired unpaid groups, allows GETs (read-only)
- Wired `checkTrial` into all 9 group-scoped route files after `resolveGroup`
- `SuperAdmin` model for platform-level admin bypass
- `resolveGroup` now checks SuperAdmin first; super admins skip group membership requirement
- `GET /api/admin/groups` and `GET /api/admin/groups/:groupId` routes for super admin group listing
- `GET /api/auth/test` diagnostic endpoint (to be removed after auth confirmed)
- 4-step onboarding wizard: Step 1 (group info + cycle), Step 2 (loan settings), Step 3 (fines), Step 4 (confirm)
- `TrialBanner` component shown when trial is expired
- Super admin bypass in `ProtectedRoute` (no onboarding redirect)
- `trialActive` and `isSuperAdmin` state in auth store; 403 `trial_expired` global response interceptor
- `scripts/seedSuperAdmin.js` — idempotent super admin seed script
- `scripts/markWilliamPaid.js` — one-time script to set William's group as paid/permanent

### Changed
- `/auth/me` response now includes `trialActive`, `trialExpiresAt`, `isPaid`, `isSuperAdmin`
- `POST /api/groups` accepts full wizard fields: `meetingDay`, `cycleStartDate`, `cycleLengthMonths`, `interestRate`, `interestMethod`, `loanLimitMultiplier`, `lateFineAmount`, `lateFineType`; sets `trialExpiresAt` on group creation
- Onboarding success shows welcome screen before redirecting to dashboard
- `auth.jsx` `/auth/me` call now passes token explicitly to avoid race condition on first load
- Removed debug aids: `GET /api/debug-auth`, `console.error` logging in `verifyToken`

---

## [2.4.0] - 2026-04-07

### Added — Clerk Auth + Multi-Group Foundation (Day 4 Sprint)

**Backend**
- **`models/GroupMember.js`**: New model replacing the old `User` model for auth purposes. Stores `clerkUserId`, `name`, `email`, `phone`, `role`, `groupId`, `active` flag. Links Clerk identity to group membership.
- **`models/Group.js`**: New model for group records (`name`, `description`, `createdBy`, `createdAt`).
- **`controllers/authController.js`**: `GET /auth/me` — resolves Clerk userId to a GroupMember record; returns `{ _id, name, role, groupId, phone, email }` or `{ code: 'NO_GROUP' }` 403 if no membership exists.
- **`routes/auth.js`**, **`routes/groups.js`**, **`routes/invites.js`**: New route files for auth, group management, and invite-based onboarding flows.
- **`middleware/auth.js`** — `verifyToken`: replaced custom JWT verify with Clerk's `getAuth(req)` check. `requireRole`: unchanged, reads from `req.role` set by group-resolution middleware.
- **`middleware/resolveGroup.js`**: Reads Clerk userId from `getAuth(req)`, looks up GroupMember, attaches `req.groupMember`, `req.groupId`, `req.role` to every protected request.

**Frontend**
- **`@clerk/clerk-react`** installed and wired into `main.jsx` via `<ClerkProvider>`.
- **`src/store/auth.jsx`** rewritten: replaced localStorage JWT pattern with Clerk hooks (`useClerkAuth`, `useUser`). Axios interceptor now calls `getToken()` (auto-refreshes the 2-min JWT) before every request. `authLoading` state prevents race conditions between interceptor setup and first API call.
- **`src/pages/SignIn.jsx`**, **`src/pages/SignUp.jsx`**: Clerk-hosted sign-in/sign-up pages using `<SignIn>` and `<SignUp>` components.
- **`src/pages/Onboarding.jsx`**: 4-step wizard — group name, member details, review, confirm. Creates a new Group + GroupMember in MongoDB after Clerk sign-up.
- **`src/pages/InviteAccept.jsx`**: Accepts invite tokens, links a signed-in Clerk user to an existing group as a new GroupMember.
- **`src/App.jsx`** — `ProtectedRoute` updated to gate on `isLoaded && !authLoading` rather than `user` being set, so the spinner resolves even if the `/auth/me` call fails.

### Changed
- `server.js`: replaced `express-jwt` / custom JWT middleware with `clerkMiddleware({ secretKey })` from `@clerk/express`. Added `allowedHeaders: ['Authorization']` to CORS config.
- `mern-vb-frontend/.env`: `VITE_CLERK_PUBLISHABLE_KEY` added alongside `VITE_API_URL`.

### Removed
- Old `authController.js` login endpoint (username + bcrypt password flow) — replaced by Clerk-managed sign-in.
- `JWT_SECRET` from backend `.env` — no longer needed.

---

## [2.3.0] - 2026-04-03

### Added
- **`interestMethod` wiring**: `createLoan` now reads `interestMethod` from GroupSettings and passes it to `calculateLoanSchedule`. Flat-rate and reducing-balance schedules are now fully driven by per-group configuration.
- **`loanLimitMultiplier` enforcement**: `createLoan` reads `loanLimitMultiplier` from GroupSettings and rejects loan requests that exceed the member's savings × multiplier cap, returning a descriptive 400 error.

### Changed
- `utils/loanCalculator.js` — added `interestMethod` parameter to `calculateLoanSchedule`; flat-rate branch computes `originalAmount × (rate/100) / durationMonths` per installment; reducing-balance branch unchanged.

---

## [2.2.0] - 2026-04-02

### Added
- **GroupSettings model** (`models/GroupSettings.js`): Single-document-per-group store for all configurable financial parameters — interest rate, interest method, default loan duration, loan limit multiplier, late penalty rate, overdue fine, early payment charge, savings interest rate, savings minimums/maximums, savings shortfall fine, cycle length, and profit sharing method.
- **GroupSettings controller** (`controllers/groupSettingsController.js`): `getSettings()` internal helper used by all financial controllers; `GET /api/group-settings` (any authenticated user); `PUT /api/group-settings` (admin only).
- **GroupSettings route** (`routes/groupSettings.js`): Mounted at `/api/group-settings` in `server.js`.
- **Seed script** (`scripts/seedGroupSettings.js`): Idempotent — seeds William's group values on first run, prints existing settings if already seeded.
- **Tests** (`tests/loanCalculator.test.js`, `tests/groupSettings.test.js`): 18 new unit tests covering calculator regression (10%/15%/5% rates), duration parameterisation, reducing balance proof, installment structure, schema validation (invalid enum values, out-of-range interest), and penalty/savings calculation parity.

### Changed
- **`utils/loanCalculator.js`** — Complete rewrite. New signature: `calculateLoanSchedule(amount, duration, interestRate)`. All three parameters required. Removed amount-based duration threshold logic (group-specific policy moved to controller layer). Replaced hardcoded `0.10` with `interestRate / 100`. Calculator is now a pure math function with no hidden state.
- **`controllers/loanController.js`** — `createLoan`: reads `defaultLoanDuration` and `interestRate` from GroupSettings instead of hardcoded `DEFAULT_DURATION = 4` / `DEFAULT_INTEREST_RATE = 10`; removed post-hoc schedule recalculation block. `repayInstallment`: reads `latePenaltyRate`, `overdueFineAmount`, and `earlyPaymentCharge` from GroupSettings instead of hardcoded `0.15`, `1000`, `200`. `updateLoan`: passes `loan.interestRate` as third argument to `calculateLoanSchedule`.
- **`controllers/savingsController.js`** — `createSaving` and `updateSaving`: reads `savingsInterestRate`, `minimumSavingsMonth1`, `minimumSavingsMonthly`, `maximumSavingsFirst3Months`, and `savingsShortfallFine` from GroupSettings instead of hardcoded `0.10`, `3000`, `1000`, `5000`, `500`.
- **`models/Loans.js`** — `interestRate` field: removed `default: 10`, changed to `required: true`. Rate now always comes from the controller via GroupSettings at loan creation time.

### Technical Notes
- 17 hardcoded financial values removed across 3 files; all replaced by GroupSettings lookups.
- `getSettings()` throws a clear error if no GroupSettings document exists — no silent fallbacks that could mask misconfiguration for a new group.
- Changing GroupSettings does NOT retroactively affect existing loans; each loan document stores its own `interestRate` at creation time.
- Fields stored in GroupSettings but not yet wired (interestMethod flat rate, loanLimitMultiplier enforcement, profitSharingMethod payout logic, cycleLengthMonths wiring) are ready for future features.

## [2.1.1] - 2026-04-01

### Fixed
- **Bank balance correction (Sprint Day 1 audit)**: Resolved a K158,989.00 discrepancy between the recorded balance (K179,622.67) and the true balance (K20,633.67). Three root causes identified and corrected:
  - **Duplicate payment transactions**: 4 phantom transactions were deleted — idah had 2 duplicate `loan_payment` entries (2× K17,500) and sampa had 2 duplicates (2× K14,000), totalling K63,000 of excess bank balance credits created during troubleshooting sessions.
  - **Patriciam data entry error**: Loan transaction `69637bb667c6d49b9d295b10` was logged as K11 instead of K11,000. The loan record had been corrected directly in the DB but the transaction record and corresponding bank balance debit were never updated. Fixed transaction amount and note.
  - **Manual `setBankBalance` override**: A prior admin override set the balance to match an external bank figure without a corresponding transaction record, causing the transaction trail to diverge from the stored balance.
  - All three corrections were applied atomically via a MongoDB session in `scripts/fixBalanceCorrection.js`. Pre-correction backups written to `mern_vb_backend/backups/`.
  - Post-fix audit confirms: recorded K20,633.67 = calculated K20,633.67, savings match (K235,300), loan payments match (K115,833.67). Difference: K0.00.

### Added
- `mern_vb_backend/scripts/fixBalanceCorrection.js` — one-time atomic correction script (backup → delete duplicates → fix patriciam tx → recalculate balance → log audit transaction → verify)

### Security / Data Integrity
- Balance correction logged as an audit `cycle_reset` transaction with full explanation, preserving the audit trail

## [2.1.0] - 2026-03-14

### Added
- **Loan Deletion**: Admins and loan officers can now delete loans that have no payments recorded
  - Deletion is blocked with a clear error message if any installment has been paid
  - Atomically restores the disbursed amount to the bank balance on deletion
  - Logs a reversal transaction for full audit trail
  - Confirmation dialog in UI shows reversal impact before proceeding

- **Operations Menu**: New dedicated "Operations" dropdown in the navbar (admin, loan_officer, treasurer)
  - Consolidates: Manage Bank Balance, Manage Payment, Add Fine/Penalty, Begin New Cycle, View Fines & Penalties, Delete All Fines (admin only)
  - "Settings" dropdown now contains only Change Password and Manage Users (admin)
  - Operations menu is hidden from members with no role permissions

- **Fine & Penalty Management**: Complete fine lifecycle management for officers/admin
  - Edit unpaid, non-cancelled fines (amount and reason/notes)
  - Void fines with a mandatory cancel reason — cancelled fines keep an audit trail; bank balance is reversed if the fine had already been paid
  - Permanently delete fines — bank balance reversed automatically if the fine was paid
  - Status badges on each fine: Paid (green), Unpaid (yellow), Cancelled (grey)

- **Fines & Penalties Viewer**: All users can now view fines relevant to them
  - Officers/admin see all fines across all members with full management actions
  - Members see only their own fines read-only, accessible from the Reports page
  - Empty state message shown when a member has no fines
  - Accessible from both the Operations menu (navbar) and the Reports page

- **Reports Page — Fines Section**: New "Fines & Penalties" card added to the top of the Reports page
  - Visible to all roles with a role-appropriate subtitle
  - Opens the Fines & Penalties modal on click

### Fixed
- **Loan Creation — Custom Duration Ignored**: `createLoan` was auto-calculating duration based only on amount thresholds, ignoring the duration entered in the form
  - K50,000 loans always created 4-month schedules regardless of what was entered
  - Now correctly reads `duration` from the request body; auto-calculates only when not provided
  - Also reads custom `interestRate` from the body and recalculates the schedule accordingly

- **Loan Edit — Duration Field Incorrectly Locked**: `EditLoanForm` was disabling all three fields (amount, interestRate, durationMonths) once any payment existed
  - Backend only restricts `amount` and `interestRate` after payments begin; duration was always editable
  - Fixed: only amount and interest rate disable after payments; duration remains editable
  - Added informational warning banner when editing a loan with existing payments

### Fixed - 13-02-2026
- **Loan Payment Allocation (Multiple Active Loans)**: Ensured repayments apply to the most recent active loan in the current cycle
  - Updated repayment logic to select latest active, non-archived loan by default
  - Added optional `loanId` targeting for explicit payment routing
  - Added audit and repair scripts to diagnose and correct misapplied loan payments

### Fixed - 06-02-2026
- **PDF Report Generation - Production Fix**: Fixed Loans and Savings PDF downloads failing in production
  - Aligned generateLoansPDF and generateSavingsPDF functions to match exact pattern of working generateTransactionPDF
  - Ensured identical API call structure, token handling, and error management across all PDF generators
  - Production deployment now supports PDF exports for all report types (Transactions, Loans, Savings)
  - Maintained backward compatibility with development environment functionality

- **PDF Report Generation**: Fixed non-functional PDF downloads for Loans and Savings reports
  - Implemented missing `generateLoansPDF` and `generateSavingsPDF` functions in Reports.jsx
  - Added proper loan installment flattening for comprehensive PDF table display
  - Updated `handleExport` function to route PDF requests to appropriate generators
  - PDF reports now work for all report types (Transactions, Loans, Savings) with consistent formatting
  - Maintained Excel export functionality while adding missing PDF capabilities

- **Legacy Payment Data Corruption**: Fixed corrupted loan installment data for patriciam user
  - Repaired loan payment records where database showed K0 payments despite transaction logs showing K9,533.67 in payments
  - Applied payment corrections: Month 1 fully paid (K4,766.67) and Month 2 partially paid (K4,400.00)
  - This addresses legacy corruption from pre-atomic transaction period (before Feb 5, 2026)
  - Created repair script for systematic correction of historical payment data discrepancies

- **Documentation Path References**: Fixed broken file path references in copilot instructions
  - Updated relative paths in `.github/copilot-instructions.md` to correctly reference project files
  - Fixed 15 file path resolution errors in VS Code problems panel
  - Ensured proper navigation from GitHub documentation to actual source files

## [2.0.4] - 2026-02-05

### Fixed - Critical Payment System Issues
- **Payment Processing Atomicity**: Implemented MongoDB sessions for atomic transaction processing
  - All payment operations now use atomic transactions to prevent partial updates
  - Enhanced error handling with automatic rollback protection
  - Fixed bank balance inconsistencies caused by failed payment operations
  - Added transaction validation before database commits

- **Frontend Data Synchronization**: Fixed loan data not updating after payments
  - Implemented global event system for real-time UI updates
  - Payment modal now dispatches `loanDataChanged` events after successful operations
  - Loans page automatically refreshes when payments are made from navigation
  - Dashboard statistics update immediately after financial transactions

- **Payment Reversal System**: Enhanced reversal logic with atomicity and corruption detection
  - Added MongoDB sessions for atomic reversal operations
  - Implemented validation to detect and prevent corrupted payment data processing
  - Enhanced error messages with specific reversal amounts and details
  - Fixed bank balance updates during payment reversals

- **Data Integrity Restoration**: Fixed corrupted loan installment data
  - Created repair script to clean up impossible `paidAmount` values in loan records
  - Reset corrupted installments where `paid=false` but `paidAmount > total`
  - Implemented validation in reversal logic to prevent future corruption

- **Bank Balance Audit and Correction**: Comprehensive financial audit system
  - Created current cycle transaction audit script for balance verification
  - Identified and corrected K42,149.95 bank balance discrepancy
  - Implemented transaction-based balance calculation for accuracy verification
  - Fixed bank balance to reflect accurate current cycle financial activity (K174,989.00)

### Enhanced - Payment and Transaction Systems
- **Transaction Type Validation**: Clarified and standardized payment type handling
  - Updated Transaction model enum to include all valid types: `['loan', 'saving', 'fine', 'payment', 'loan_payment', 'payout', 'cycle_reset']`
  - Fixed transaction type mismatches that caused payment processing errors
  - Improved error messages for invalid transaction types

- **Payment Modal User Experience**: Enhanced payment confirmation and error handling
  - Updated frontend to parse and display actual backend error responses
  - Improved success messages to show detailed payment breakdowns
  - Fixed double message display (success + error) issue
  - Enhanced payment type labeling for clarity

- **Loan Management Robustness**: Strengthened loan processing with better validation
  - Added corruption detection in payment processing workflows
  - Enhanced installment payment tracking with detailed payment dates
  - Improved loan status calculation and fully-paid determination
  - Added comprehensive transaction logging for audit trails

### Technical Improvements
- **Database Session Management**: Implemented proper MongoDB session handling
  - Updated `updateBankBalance` and `logTransaction` utilities to support sessions
  - Enhanced error handling in session-based operations
  - Improved transaction consistency across all financial operations

- **Audit and Monitoring Tools**: Created comprehensive financial audit capabilities
  - Current cycle transaction analysis scripts
  - Bank balance verification and correction tools
  - Cross-verification between transaction logs and data collections
  - Detailed financial activity reporting
## [2.0.3] - 2026-01-11

### Fixed - 11-01-2026
- **Loan Duration Edit Functionality**: Fixed restriction preventing loan duration updates after loan creation
  - Removed overly restrictive blocking of `durationMonths` field edits for existing loans
  - Updated loan calculator to accept custom duration parameter instead of auto-calculation only
  - Enhanced loan recalculation logic to handle duration changes while preserving paid installments
  - Added smart installment recalculation that adjusts only unpaid installments when duration changes
  - Fixed issue where loan officers and treasurers couldn't modify loan terms as intended
  - Improved loan schedule calculation for both new loans and loans with partial payments

### Enhanced - 11-01-2026
- **Intelligent Loan Recalculation**: Improved loan schedule updates for duration changes
  - For loans with no payments: Complete schedule recalculation with new parameters
  - For loans with payments: Preserves paid installments while recalculating remaining schedule
  - Automatic handling of duration extension (adds installments) and reduction (removes excess unpaid installments)
  - Maintains loan integrity and payment history while allowing necessary adjustments
- **Flexible Loan Duration Management**: Enhanced duration handling in loan calculator utility
  - Loan calculator now accepts optional custom duration parameter
  - Maintains backward compatibility with automatic duration calculation based on loan amount
  - Enables precise control over loan terms for different member situations

## [2.0.2] - 2026-01-11

### Fixed - 11-01-2026
- **Loan Edit Functionality**: Fixed critical bug where loan edits were not being saved properly
  - Corrected backend `updateLoan` function field update logic that prevented loan parameter changes
  - Fixed improper handling of restricted vs allowed fields during loan updates
  - Added automatic loan schedule recalculation when amount is modified (only when no repayments have started)
  - Resolved issue where loan amount, interest rate, and duration changes were being blocked incorrectly

### Added - 11-01-2026
- **Enhanced Loan Edit UI**: Improved user experience for loan editing interface
  - Added clear field labels to EditLoanForm component (Amount, Interest Rate, Duration, Notes)
  - Implemented proper label-input association for better accessibility
  - Enhanced form layout with better spacing and visual hierarchy
  - Added descriptive placeholders and improved textarea sizing for notes field
- **Bank Balance Auto-Adjustment**: Automatic bank balance updates when loan amounts are edited
  - Added logic to adjust bank balance when loan amounts are modified
  - Calculates difference between old and new loan amounts and updates bank accordingly
  - Creates audit trail transactions for all bank balance adjustments from loan edits
  - Only applies adjustments when no repayments have been made (preserving loan integrity)
- **Extended Bank Balance Management Permissions**: Expanded access to bank balance management
  - Updated role permissions to allow loan_officer, treasurer, and admin to manage bank balance
  - Previously only admin users could update bank balance, now aligned with other financial operations
  - Maintains security while improving operational flexibility for authorized financial roles

### Changed - 11-01-2026
- **Improved Role-Based Access Control**: Enhanced consistency across financial management features
  - Bank balance management now follows same role pattern as loan and savings management
  - Better alignment of permissions across all financial operations

## [2.0.1] - 2026-01-04

### Added - 04-01-2026
- **Savings Edit Functionality**: Added ability for authorized users (admin, treasurer, loan_officer) to edit existing savings entries
  - New `updateSaving` API endpoint (`PUT /api/savings/:id`) with role-based access control
  - Created `EditSavingsForm` component following established design patterns from loan edit functionality
  - Added edit buttons to savings entries on the Savings page with modal-based editing interface
  - Comprehensive validation and error handling for savings updates
  - Automatic bank balance adjustment when savings amounts are modified
  - Transaction logging for audit trail of savings adjustments
  - Form pre-population with existing savings data for seamless editing experience

### Fixed - 04-01-2026
- **Transaction Logging**: Fixed transaction type enum validation error
  - Corrected `saving_adjustment` transaction type to use valid `saving` enum value
  - Resolved console errors during savings edit operations
  - Improved transaction logging consistency across the application

## [2.0.0] - 2026-01-04

### Added - 04-01-2026
- **Enhanced Reporting System**: Comprehensive cycle-based data reporting with historical access
  - Added "Select Report Period" modal for choosing between current cycle and historical cycle data
  - New enhanced report endpoints (`/api/reports/enhanced`, `/api/reports/cycles`) supporting cycle-based filtering
  - Intelligent cycle detection: automatically identifies archived data even without explicit cycle management
  - Historical cycle dropdown with formatted cycle names and dates (e.g., "Cycle 1 (Sep 5, 2025)")
  - Support for both current active data and historical archived data in all report types
  - Enhanced data transformation with robust null/undefined value handling for reliable report generation
  - Improved column mapping between backend data structure and frontend display tables
  - Reports now show comprehensive loan details: installments, principal, interest, payment status, dates
  - Enhanced savings reports with interest earned, fines, and payment dates
  - Detailed transaction reports with user information, transaction types, amounts, and notes
  - Automatic fallback for legacy data without cycle numbers (creates "Historical Data" cycle option)

### Added - 03-01-2026
- **New Cycle Management System**: Comprehensive feature for resetting the banking cycle while preserving historical data
  - Added "Begin New Cycle" functionality accessible via settings dropdown for admin, treasurer, and loan_officer roles
  - Automatic generation and download of CSV backup reports (loans, savings, transactions, fines) before cycle reset
  - Complete reset of current cycle data: loans, savings balances, fines, and bank balance return to zero
  - Historical data preservation: all previous cycle data archived with cycle metadata for future reporting
  - Added cycle tracking fields to all data models (cycleNumber, cycleEndDate, archived)
  - New API endpoints: `/api/cycle/begin-new-cycle`, `/api/cycle/historical-reports`, `/api/cycle/available-cycles`
  - Updated all controllers to filter archived data, ensuring current dashboard shows only active cycle data
  - Enhanced settings dropdown with click-outside-to-close behavior and proper UX patterns
  - Added BeginNewCycleModal with 3-step process: confirmation, processing, and completion feedback
- Updated favicon and app title for better branding
- Added admin password reset script for development convenience

### Changed - 04-01-2026
- **Reports System Overhaul**: Completely redesigned reporting system for better usability and data access
  - Replaced single-cycle reports with flexible current/historical cycle selection
  - Updated frontend column mappings to match enhanced backend data structure
  - Improved data transformation logic to handle edge cases and missing data gracefully
  - Enhanced report modal with better pagination and data display formatting
  - Reports now leverage the cycle management system for seamless historical data access

### Changed - 03-01-2026
- Moved "Begin New Cycle" from main dashboard to settings dropdown for better UX (infrequent but critical action)
- Improved settings dropdown behavior to close when clicking outside, following modern app patterns
- Enhanced data isolation between cycles while maintaining complete audit trail
- Updated all data retrieval methods to exclude archived records from current cycle operations

### Fixed - 04-01-2026
- **Data Display Issues**: Resolved critical reporting problems
  - Fixed column key mismatches preventing data from appearing in report tables
  - Improved handling of undefined/null createdAt dates and other missing fields
  - Enhanced data transformation to gracefully handle loans without installments
  - Fixed date formatting inconsistencies across all report types
  - Resolved frontend-backend data structure alignment issues
- Removed debugging code and temporary files for clean production deployment

### Fixed - 03-01-2026
- Fixed syntax errors in React components with proper JSX quote handling
- Resolved AuthContext export issues in Dashboard component
- Improved dropdown component patterns for better accessibility and usability

### Added - 02-09-2025
- Added ability for admin, loan officer, and treasurer to edit existing loans via new backend endpoint and frontend modal.
- Added ability to reverse/remove a loan repayment (installment) made in error, with backend API and frontend UI for authorized roles.
- Added support for partial loan repayments: backend now tracks paidAmount for each installment, allows partial payments, and carries over overpayments to subsequent installments.
- Frontend now displays paid and remaining amounts for each loan installment, improving clarity for borrowers and staff.
- Added EditLoanForm component and integrated edit/reverse dialogs in Loans page.
- Updated backend loan model to include paidAmount field for installments.
- Updated payment controller logic to support partial payments and overpayment carryover.
- Added route and controller for reversing installment payments.
- Added concurrently to root package.json and setup for running both backend and frontend dev servers with pnpm start.

### Changed - 02-09-2025
- Improved loan repayment workflow to support partial payments and display payment progress in the UI.
- Updated Loans page UI to show paid/remaining amounts for each installment.
- Updated backend and frontend logic to ensure only authorized roles can edit loans or reverse payments.

### Fixed - 02-09-2025
- Fixed error when posting partial repayments by updating backend logic to accept and track partial payments.
- Fixed UI to provide clear feedback on payment status and errors.

### Added - 20-07-2025
- Full savings history table for all users, visible to everyone, with responsive design.
- Backend endpoint `GET /api/savings` to return all savings with user info populated.
- Add Savings and Add Loan forms and backend now use username instead of userId for posting and repayments, improving usability for admins and users.

### Fixed - 20-07-2025
- Fixed bank balance calculation bug (string concatenation) by ensuring numeric addition in `updateBankBalance`.
- Improved responsive/mobile-first layout for Savings page and table, ensuring usability on all screen sizes.
- General UI/UX polish for mobile and desktop.

### Added
- Transactions management feature:
  - `models/Transaction.js`: Mongoose model for transaction records (loan, saving, fine).
  - `controllers/transactionController.js`: Controller for logging and retrieving transactions.
  - `routes/transactions.js`: API endpoints for admin and user transaction retrieval.
- New savings and threshold endpoints in `routes/savings.js`:
  - Endpoints for exporting savings reports and dashboard stats are defined, but not yet implemented in the controller.

### Technical Details
- The `json2csv` package is required for CSV export endpoints but is not yet listed in `package.json`.
- The `exportSavingsReport` and `getDashboardStats` endpoints are referenced in routes but not implemented in the controller.

### Changed
- N/A

### Deprecated
- N/A

### Removed
- N/A

### Fixed
- Fixed missing `mongoose` imports in model files (e.g., `Savings.js`, `Transaction.js`), which caused backend crashes on startup.
- Corrected model import paths in controllers to match actual filenames (e.g., `require('../models/Savings')` instead of `require('../models/Saving')`, and `Loans` instead of `Loan`).
- Installed the `json2csv` package in the backend to resolve module not found errors for CSV export features.
- Added the missing `exportSavingsReport` handler to `controllers/savingsController.js` to resolve route handler errors and enable savings CSV export.
- Fixed route handler errors by ensuring all route handlers are defined functions and match their exports.
- Documented troubleshooting steps for backend startup errors, 404s, and 500s, improving project stability and maintainability.

### Security
- N/A

### Frontend (mern-vb-frontend)

#### Added
- Authentication context store (`src/store/auth.js`) with login, logout, token management, and Axios interceptor for secure API requests.
- Login page (`src/pages/Login.jsx`) with form, error handling, and integration with auth context.
- Role-based routing in `src/App.jsx` using React Router, with automatic redirection to dashboards based on user role (admin, treasurer, loan officer, member).
- Dashboard stubs for each user role.

### Backend
- Updated backend server to use direct require for auth routes: `app.use('/api/auth', require('./routes/auth'))` in server.js for improved clarity and hot-reload compatibility.

### Frontend
- Added Vite dev server proxy configuration to vite.config.js to forward /api requests to backend (fixes 404 on API calls during development).
- Renamed auth context file to auth.jsx for JSX compatibility.
- Fixed missing dependencies for export features: ensure jspdf-autotable, xlsx, and jspdf are installed.

## [3.26.0] - 2026-12-02
### Added
- PWA install banner/snackbar for easy add-to-homescreen experience.
- Custom splash screen and theming via manifest: branded background and theme color (#2979FF).
- Maskable icons for better appearance on all devices.
- App shortcuts for quick access to 'Add Loan' and 'View Reports' from the homescreen/app icon.
- Manifest description for improved install experience.

### Changed
- Updated vite.config.js to enhance PWA manifest and runtime caching.
- Updated all frontend API calls to use API_BASE_URL from environment variables for correct backend communication in both local and production environments.
- Added src/lib/utils.js to centralize API base URL usage.

## [3.26.0] - 2026-12-02
### Added - 21-07-2025
- Refactored Loans and Savings pages to use a mobile-first accordion view for each user, replacing the previous table layouts.
- Each loan and savings entry is now displayed as a card-like accordion item with modern UI touches: icons, color coding, rounded corners, and shadows.
- Collapsed view shows user name and total (loan amount or total savings); expanded view shows detailed breakdowns (repayment schedule for loans, monthly savings for savings) with dates and notes.
- Grouped savings and loans by user for easier navigation and improved mobile usability.

### Changed - 21-07-2025
- Improved consistency and modern feel across the app by unifying the UI patterns for displaying financial data.
- Enhanced mobile experience and accessibility for both Loans and Savings pages.
- Switched PDF report generation for Loans, Savings, and Transactions to pdfmake for full Node.js compatibility and reliable tabular output.
- Centered and constrained the Reports page layout for a modern, consistent look on all screen sizes.
- Improved navbar icon sizing and dashboard/reports UI consistency.
- Fixed mobile and desktop alignment issues for all major pages.

## [0.1.0] - 2025-07-03

### Added
- Project initialization and basic folder structure
- MongoDB Atlas cloud database connection configuration
- Server.js with Express.js setup and MongoDB connection
- Environment variable configuration for secure database credentials
- Database connectivity test script for validation
- Essential npm packages for backend development

### Technical Details
- **Database**: MongoDB Atlas cloud instance configured
- **Server**: Express.js server running on port 5000 (configurable via PORT env var)
- **Package Manager**: pnpm for efficient dependency management
- **Environment**: Development setup with nodemon for auto-restart
- **Connectivity**: Successfully tested MongoDB Atlas connection via testdbconn.js

### Next Steps
- Implement user authentication system
- Create data models for banking operations
- Set up API routes for core banking functionality
- Implement middleware for request validation and authentication
- Add error handling and logging mechanisms

## [0.2.0] - 2025-07-05

### Added
- User authentication system:
  - `authController.js` for login and JWT issuance
  - `auth.js` middleware for JWT verification and role-based access control
  - `roles.js` middleware placeholder
- User management:
  - `userController.js` for creating, listing, and deleting users
  - `User.js` Mongoose model for user schema with roles and password hashing
- API routes:
  - `routes/auth.js` for login endpoint
  - `routes/users.js` for user CRUD endpoints, protected by authentication and admin role
- .gitignore file to exclude node_modules, environment files, logs, build artifacts, and IDE files

### Changed
- Updated `package.json` to add `dev` and `start` scripts for backend server management

### Technical Details
- All user management endpoints are protected by JWT authentication and admin role checks
- Passwords are securely hashed using bcryptjs
- JWT secret is loaded from environment variables

### Next Steps
- Implement additional banking features (accounts, transactions, loans)
- Expand user roles and permissions
- Add more comprehensive error handling and validation

## [0.3.0] - 2025-07-10

### Added
- Loan management feature:
  - `models/Loans.js`: Mongoose model for loan schema, including installments, penalties, and payment tracking.
  - `controllers/loanController.js`: Controller for creating loans, fetching user loans, and handling installment repayments with penalty logic.
  - `routes/loans.js`: API routes for loan creation, repayment, and fetching user loans, protected by authentication and role-based access.
  - `utils/loanCalculator.js`: Utility for calculating loan schedules, interest, and installment breakdowns.
- Scripts:
  - `scripts/seedAdmin.js`: Script to seed an initial admin user into the database.
  - `scripts/testdbconn.js`: Script to test MongoDB Atlas connection and ping the database.
- User model and roles:
  - Expanded user roles to include `treasurer`, `loan_officer`, and `member` in `models/User.js`.
  - User schema now includes name, email, and phone fields.
- Middleware:
  - Enhanced JWT authentication and role-based access control in `middleware/auth.js`.

### Changed
- `server.js`: Now loads environment variables with `dotenv`, registers new routes, and uses updated MongoDB client options.

### Technical Details
- Loan creation, repayment, and penalty logic are now available via protected API endpoints.
- Admin seeding and database connection testing scripts facilitate setup and deployment.
- User and loan management endpoints are protected by JWT authentication and role checks.

### Next Steps
- Implement account and transaction features.
- Expand error handling and validation for all endpoints.
- Add frontend integration for new loan features.

## [0.4.0] - 2025-07-11

### Added
- Savings management feature:
  - `models/Savings.js`: Mongoose model for user savings, fines, and interest.
  - `controllers/savingsController.js`: Controller for creating and fetching user savings, including fine and interest logic.
  - `routes/savings.js`: API routes for savings creation and retrieval, protected by authentication and role-based access.
- Threshold management feature:
  - `models/Threshold.js`: Mongoose model for cycle-based savings/loan thresholds.
  - `controllers/thresholdController.js`: Controller for creating and fetching threshold data.
- Loan report export:
  - `controllers/loanController.js`: Added `exportLoansReport` endpoint to export loan data as CSV (uses `json2csv`).

### Changed
- No major changes to existing features since last release.

### Fixed
- N/A

### Security
- N/A

### Technical Details
- Savings and threshold features are now available via protected API endpoints.
- Loan report export requires the `json2csv` package, which is used in the backend but not yet listed in `package.json` (should be added for production use).

### Next Steps
- Add `json2csv` to backend dependencies.
- Implement frontend integration for savings and threshold features.
- Expand reporting and analytics capabilities.

## [0.5.0] - 2025-07-12

### Added
- Modern, mobile-first admin dashboard with card-based layout for main admin actions (Loans, Savings, Thresholds, Reports), each with icons, descriptions, and navigation buttons.
- Sticky, centered navbar at the top of the UI, visible across all authenticated screens, with four main navigation items (Dashboard, Loans, Savings, Reports) and a logout button on the far right.

### Changed
- All main content and navigation are now horizontally centered using responsive containers for a consistent, mobile-first user experience.
- Updated layout to wrap all authenticated routes in a layout component that includes the navbar.

### Technical Details
- Utilized `react-icons` for modern iconography in dashboard cards and navbar.
- Used existing Card and Button UI components for consistent styling.
- Navbar and dashboard are fully responsive and visually aligned with modern UX best practices.

### Added (continued)
- Implemented detailed Add Loan form (member, amount, interest, start date, duration, notes) and Add Savings form (member, amount, date, notes) as reusable components in `src/features/loans/AddLoanForm.jsx` and `src/features/savings/AddSavingsForm.jsx`.
- Integrated these forms into the Loans and Savings pages, enabling users to add new loans and savings directly from the UI.
- Forms include success/error feedback, mobile-first styling, and clear form reset on success.
- Admin settings menu in the navbar for admins, providing access to:
  - Manage Users (navigation stub)
  - Manage Bank Balance (modal to view/update balance)
  - Change Password (modal to change current user's password)
  - Manage Payment (modal to record repayments and payouts)
- Modal components for bank balance, password, and payment management in `src/components/ui/`.
- Backend endpoints for changing password (`PUT /api/users/:id/password`) and managing payments (`POST /api/payments/repayment`, `POST /api/payments/payout`).
- Automatic bank balance updates on loan, saving, repayment, and payout actions.
- Admins can now edit user details and change user passwords directly from the Manage Users page in the frontend.
- Added Edit button to user table; form is reused for both adding and editing users, with cancel option for edit mode.
- Backend now supports updating user details via `PUT /api/users/:id` (admin only), in addition to password changes.
- Improved admin workflow for user management (create, edit, delete, password reset).

### Added - 21-07-2025
- Fines system refactored: fines are now only credited to the bank balance when paid, not when issued. Fines are tracked in a dedicated Fine model with paid/unpaid status.
- Added backend endpoints to issue fines, pay fines, fetch unpaid fines, and delete all fines (admin only).
- Fine payment workflow updated: frontend now uses a dropdown to select unpaid fines for payment.
- Added admin-only 'Delete All Fines' button to settings menu for quick reset/testing.
- Dashboard 'Total Fines' card now shows only outstanding (unpaid) fines.
- All dashboard stats endpoints are now accessible to all authenticated users, not just admins, so members can see dashboard stats.
- General UI/UX improvements for payment and fines management.

### Added - 22-07-2025
- Set up Jest and React Testing Library for both backend and frontend.
- Added Babel configuration for frontend test compatibility.
- Scaffolded unit and integration tests for backend (auth/role middleware, loans/savings controllers, report generation).
- Scaffolded component and page tests for frontend (DashboardStatsCard, Users management, PWA install banner).
- Fixed test reliability issues (async act, text matchers, placeholder ambiguity, import.meta.env mocks).
- Updated test assertions to match actual UI/component output.

### Added - 30-07-2025
- Enabled Loan Officer role to record loan repayments via the `POST /api/payments/repayment` route.
- Updated backend repayment controller logic to:
  - Accept `username` instead of `userId`
  - Lookup user document before logging transactions or applying payments
  - Automatically mark loan installments as paid and update loan status accordingly
- Enhanced loan repayment validation with:
  - Graceful handling of overpayments, completed loans, and invalid usernames
  - Accurate tracking of repayment per installment with interest
- Frontend: Updated `ManagePaymentModal.jsx` to:
  - Use `username` input instead of `userId`
  - Send correctly structured repayment and payout requests to backend
- Added full error and success state handling to loan repayment workflow

### Fixed - 30-07-2025
- Fixed CastError and ObjectId validation errors caused by mismatch between username and userId in repayment payloads
- Corrected loan transaction logging bug that prevented repayments from affecting bank balance or loan status
- Improved loan controller logic to prevent duplicate installment payments and unexpected loan overpayment

### Changed - 30-07-2025
- Reworked repayment backend to align with frontend UX expectations and simplify member lookup via username
- Updated transaction logging system to gracefully handle non-loan payments like repayments and payouts
- Improved user experience and error clarity in payment modal

### Technical Details
- `controllers/paymentController.js` now resolves user ID from username before recording repayment
- `transactionController.logTransaction()` supports new `repayment` type for audit trail
- `Loan.findOne()` queries adjusted to use correct user reference and loan filters
- Frontend `ManagePaymentModal.jsx` renamed local state from `userId` to `username` and updated payload structure

## Fixed - 31-07-2025
- Fixed Generate/View Transactions report on Reports page to allow all users to view reports. Previously only the admin could veiw
- Fixed transactions report export to Excel. Reordered the route/transactions.js to match what the controller was expecting.


## Added – 01-08-2025
- Replaced backend PDF report generation with frontend PDF exports using jspdf and jspdf-autotable for a simpler, dependency-free approach.
- Integrated frontend PDF generation for Transactions, Loans, and Savings reports.
- Refactored Reports.jsx to use exportToPDF() for generating and downloading PDFs client-side.
- Created reusable column definitions and transformation logic to ensure clean, structured PDF output.
- Added support for downloading reports in both Excel (CSV/XLSX) and PDF formats directly from the frontend.

## Changed – 01-08-2025
- Refactored src/lib/export.js to support frontend PDF generation using jspdf:
- Supports auto-detection of columns when none are provided.
- Converts nested fields like userId.username into flattened columns for easier export.
- Removed backend /api/transactions/export/pdf route and its corresponding controller function (exportTransactionsReportPDF) to eliminate unused or conflicting routes.
- Updated Reports.jsx to decouple all export functionality from the backend for PDF generation.
- Replaced pdfmake implementation in controllers (transactions and savings) with frontend-generated PDF exports using jspdf.

## Fixed – 01-08-2025
- Fixed route collision in routes/transactions.js caused by incorrect ordering of dynamic routes (:userId) before static routes like /export.
- Resolved backend crash during server startup by ensuring all route handlers reference valid exported controller functions.
- Fixed PDF export functionality for Savings and Loans reports, which previously failed due to font issues and complex backend dependencies.

Removed – 01-08-2025
- Deprecated pdfmake usage in the backend in favor of frontend PDF rendering using jspdf, which is more portable and better integrated with the React UI.
- Removed exportTransactionsReportPDF() and exportSavingsReportPDF() from backend controllers to reduce maintenance complexity.