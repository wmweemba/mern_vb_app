# Plan: Kamesha Phase C, penalty review (propose, approve, apply)

**Status:** draft 2026-12-02 (Opus), for William's approval before a Sonnet session starts.
**Parent:** `docs/plan_kamesha_demo.md`. The rules are in sections 2.2 to 2.4, the outline is in section 4 Phase C, and the November cases are in section 8. Kept-in-bank money is in section 2.7, rule 4.
**Already in place:**
- Phase A: the `penaltyRules` settings in `GroupSettings`.
- Phase B: `receivedAt` on Savings, loan instalment `payments[]`, Transaction, Fine and MemberCredit, parsed in `utils/receivedAt.js` (Lusaka time).
- Phase D: forced loans, and money kept in the bank.

---

## 1. What it does

After a meeting, an officer opens **Penalty review** for that meeting. The app proposes a penalty line for each member who paid late or didn't pay. An officer approves, edits or waives each line, then applies them all in one confirmed action. Each applied line becomes an unpaid `Fine`. Nothing touches the bank balance until a fine is paid, as today.

It's only available when `penaltyRules.enabled` is true. Every other group sees no change.

## 2. Rules, made exact for the code

**Times.** All of these are in Africa/Lusaka time.
- **Meeting date:** the `meetingRule.nth` occurrence of `meetingRule.weekday` in the calendar month. For Kamesha that's the 2nd Saturday.
- **Deadline:** the meeting date minus `paymentDeadline.daysBeforeMeeting`, at `paymentDeadline.time`. For Kamesha that's Friday at 23:59, so anything up to 23:59:59 is on time.
- **Cutoff:** the meeting date at `nonPaymentCutoff.time`, which is 14:00.

**Arrival time of a payment.** Use `receivedAt`. If it's missing, fall back to `date` (savings) or `recordedAt`/`paymentDate` (instalment payments). A fallback that falls on the meeting day itself carries no real time, so the line is marked **"time unknown"**. It's proposed as late, and the officer confirms or changes it.

**Which month a meeting covers.** The meeting in calendar month `M` covers:
- **Savings:** the cycle month for `M`. Cycle month 1 is the month of the cycle's start date, and `Saving.month` is that index.
- **Instalments:** for each scheduled (not revolving) loan, instalment `k` is due at the meeting in the loan's month plus `k`. The loan's month is the Lusaka calendar month of `createdAt`. A loan taken in October has instalment 1 due at the November meeting, as Patricia Mwale's does.

**Bands for one item (savings, or this month's instalment).**
- **On time:** the full amount is paid by the deadline. No line.
- **Late:** the full amount is paid by the cutoff, but not all of it by the deadline. Penalty: `latePaymentFee` (K200).
- **Non-payment:** not fully paid by the cutoff.
  - **Savings:** `missedSavingsFine` (K500), which replaces the K200.
  - **Instalment:** `missedInstalmentRate` % of (the instalment's scheduled total minus what was paid by the cutoff), rounded to 2 decimals. This replaces the K200.

**Savings amount due.** `minimumSavingsMonth1` in cycle month 1 and `minimumSavingsMonthly` after that. Cancelled savings never count.

**Instalment payments.** Count only payments recorded against that instalment (`installments[].payments`). Lateness is judged on this month's instalment only. Money towards older arrears doesn't count and attracts no new fee (Katongo). A payment row's arrival time covers its whole amount, including any part taken from kept-in-bank money (`creditAmount`). So kept money makes nothing on time by itself: Patricia Mwale's K2,400 arrived after 14:00, which gives 15% × 2,400 = K360.

**Schedule overrun.** At the first meeting after a loan's last instalment was due, if the loan still isn't fully paid: one line of `endOfScheduleFine` (K1,000). That's once per loan, ever, so skip it if any earlier applied review already charged it.

**Who is covered.**
- Active `GroupMember`s with a Saving or Loan in the current cycle, plus every active member for savings from cycle month 1.
- Forced loans are scheduled loans and are covered the same way.
- Revolving loans are skipped; they have no instalments.
- Archived records are ignored.

**Overlap with the existing savings shortfall fine.** `savingsController` already puts `savingsShortfallFine` on a Saving that is under the minimum when it's entered.
- For a group with `penaltyRules.enabled`, the review is the only source of savings penalties.
- Sonnet must check how `savingsShortfallFine` is recorded: on the Saving's `fine` field, or as a `Fine` document.
- The fix should be either to skip it when `penaltyRules.enabled`, or to say clearly why the two can't double-charge.
- Groups without penalty rules are unchanged.

**Meeting fines** (K10, K50, K300) stay manual, as today.

## 3. The review itself

**Model.** `PenaltyReview`:
- `groupId`, `cycleNumber`, `meetingDate`;
- `status: 'draft' | 'applied'`;
- `lines[]`, with each line holding:
  - `memberId` and `username`;
  - `kind`: `late_savings`, `missed_savings`, `late_instalment`, `missed_instalment` or `schedule_overrun`;
  - `loanId` and `installmentMonth`, where they apply;
  - `basis`: amount due, paid by the deadline, paid by the cutoff, last arrival time, and a time-unknown flag;
  - `proposedAmount`;
  - `decision`: `pending`, `approved`, `edited` or `waived`;
  - `finalAmount`;
  - `reason`, required for an edit or a waiver;
  - `decidedBy` and `decidedAt`;
  - `fineId`, set once the line is applied.
- Also `createdBy`, `appliedBy` and `appliedAt`.
- Unique index on `{ groupId, meetingDate }`.

**Run.** `POST /api/penalty-reviews/run { meetingDate }`. It's allowed only for dates in the current cycle, up to today.
- If there's no review for that meeting, create a draft.
- If a draft exists, recompute it. Keep each existing decision whose line key (member, kind, loan, instalment) still exists with the same proposed amount. Otherwise reset that line to pending, with a note that the basis changed.
- An applied review is frozen. Return 409.

**Decide.** `PATCH /api/penalty-reviews/:id/lines/:lineId { decision, amount?, reason? }`, on drafts only.
- An edit needs an amount of 0 or more and a reason.
- A waiver needs a reason.
- Admin, treasurer and loan officer may all decide (decision 5 in the master plan).

**Apply.** `POST /api/penalty-reviews/:id/apply`. Refuse while any line is pending, or if the review is already applied. In one MongoDB session:
- Each approved or edited line with a final amount above 0 becomes an unpaid `Fine` for that member: `loanId` and `installmentMonth` for instalment lines, a `note` naming the meeting and kind, `issuedBy` set to the applier, and the cycle fields set.
- Write `fineId` onto each applied line.
- Set the review to `applied`.

Waived lines and zero-amount edits create nothing. The bank balance isn't touched. Nothing else changes: fine payment stays the existing path.

**Read.**
- `GET /api/penalty-reviews?cycle=` lists reviews.
- `GET /api/penalty-reviews/:id` returns one review.
- `GET /api/penalty-reviews/meetings` gives this cycle's meeting dates, with each one's review status, to prefill the picker.

**Roles.** Admin, treasurer and loan officer can run, decide, apply and read. Members get no access to reviews. They see their applied penalties as ordinary fines, as today.

**Tenant scope.** Every query uses `{ ...req.groupScope }`. Static routes go before `/:id` (Express 5 order).

## 4. Screen

A new page, **Penalty review**, in the nav for admin, treasurer and loan officer, shown only when `penaltyRules.enabled`. It follows `UI_SPEC.md` and uses `components/ui/Select.jsx`.
- A meeting picker, prefilled with the latest past meeting, then "Run review" or "Refresh review".
- A table of lines with member, kind, basis (due, paid on time, paid by 14:00, arrival time, and a time-unknown badge), proposed amount, and decision controls (approve, edit with amount and reason, waive with reason), plus totals.
- "Approve all remaining" as a convenience, which still needs a confirm.
- "Apply penalties", with a confirm dialog stating the count and the total. It's disabled while lines are pending.
- An applied review shows read-only, with who applied it and when.
- PDF and Excel export through `src/lib/export.js`, in the shape of the meeting's penalty list, so the accountants can compare it with their sheet.

## 5. Tests (Sonnet)

**Unit tests for the band logic, using the master plan's November cases.** Meeting Sat 14 Nov 2026, deadline Fri 13 Nov 23:59, cutoff 14:00:
- **Edna:** savings K1,000 arrived Sat 09:00 and her instalment came on time. Expect `late_savings` K200 only.
- **Katongo:** her Nov instalment was covered on 5 Nov, then arrears money came Sat 05:34 and 13:27. Expect no instalment line; savings were on time.
- **Patricia Mwale:**
  - Savings K1,000 and an instalment of K2,400 (K400 cash plus K2,000 kept) both arrived after 14:00.
  - Expect `missed_savings` K500 and `missed_instalment` K360.
  - The group later accepted K200 + K360, which the tests model as an edit with a reason.
- **Idah:** K4,000 paid on time against a K14,666.67 instalment. Expect `missed_instalment` 15% × 10,666.67 = K1,600.
- An exact-deadline boundary: 23:59:59 counts as on time, and 00:00 on Saturday is late.
- Another boundary: 13:59 is late, and 14:00 counts as non-payment.
- Time unknown: a fallback date on the meeting day gives the flag.
- Schedule overrun: proposed once, and not proposed again after an applied review charged it.
- Revolving loans are skipped. A group with `penaltyRules.enabled = false` gets 403 or 404 from every endpoint.

**API tests.**
- Run is idempotent, and a re-run keeps decisions while resetting changed lines.
- An edit or waiver without a reason is a 400.
- Apply refuses pending lines.
- Apply creates Fines with the right fields and leaves the bank balance and Transactions unchanged.
- Applying twice is a 409, and an applied review can't be changed.
- Tenant isolation: another group's review is a 404.
- A member role gets 403.

**Frontend tests.** The page renders lines, the decision flow, apply disabled while lines are pending, and the export call.

## 6. Out of scope

- Arrears interest (rule 2.3 interest). That's Phase E.
- Recalculating loan schedules.
- Automatic runs, or notifications to members.
- Paying fines (the existing path).
- The parked kept-money and loan-limit items.
