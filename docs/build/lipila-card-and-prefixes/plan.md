# Build: lipila-card-and-prefixes

**Goal:** Fix the bug that stops Grace's group (Simon Peter, Airtel `057…`) from paying by mobile
money, make number validation hold for every ZICTA mobile range so this cannot recur on another
new prefix, and add **card payments** (Visa/Mastercard via Lipila's hosted checkout) next to mobile
money on `/upgrade`. Card uses the existing attempts model, webhook, poll fallback and the single
`resolveAttempt` path. Manual super-admin activation, extension, mark-unpaid and trial edits are
unchanged and remain the fallback of record.

**Repo:** /Users/williammweemba/Dev_Projects/mern_vb_app · **Branch:** build/lipila-card-and-prefixes · **Base:** 1042f11 (main, 2026-12-09; re-read `git log -1 main` at approval and update)
**Status:** U1–U2 shipped (71da781, 2026-12-09). **Card units U0, U3–U11 PAUSED** (see below).

> **CARD PAUSED — 2026-12-09. Do not build or enable card until this note is removed.**
> A real K1 production card payment (reference `c360-k1card-1796818629738`, identifier
> `LPLXC-20261209-121711-784-2416`, wallet "Chama360 Subscriptions" 5429) debited William's card
> immediately, but the browser stopped on a blank PrimeNetPay 3-D Secure page
> (`api.cardrest.primenetpay.com/payments/3ds/authenticate/…`), Lipila kept it `Pending` with
> `externalId: null`, no webhook was sent, and the wallet was never credited. William's earlier K1
> portal payment link showed the same symptom. Lipila (Bruno Chanda, 2026-12-09 14:50 and 15:29)
> confirmed it is a known issue they are fixing with their provider, "might take a bit of time",
> and said **"Do not enable"** card payments yet. Full capture:
> `~/Dev_Projects/lipila-sandbox-spike/docs/RESULTS.md`.
>
> **To resume:** Lipila confirms the fix → William makes one new K1 card payment with
> `tests/prod-k1-card-initiate.cjs` run in the Chama360 backend container (it worked well for the
> initiate; the spike's own `.env.production` has no key and production wallets only accept
> whitelisted IPs) → U0's six values are recorded → card units restart from U3.
>
> **Design change required on resume (C8, from this incident):** a card can be charged while
> Lipila stays `Pending` indefinitely. So a card attempt still pending after 30 min must (a) show
> as "card stuck at provider" in `listPendingSubscriptionPayments.js` and the super-admin Billing
> tab, and (b) show the treasurer "If your card was charged, contact support with reference
> <ref>" instead of only "Try again", so nobody pays twice. Add both to U6/U8/U9 before building.
**Written:** 2026-12-09 by Opus. **Orchestration:** Opus orchestrates and reviews every gate and
every `risk: high` diff; Sonnet implements and reports; Haiku only where tagged.

**Two-phase delivery (important):** U1–U2 (the prefix fix) are a **hotfix that ships first, on
its own**, because a paying customer is blocked today. The card units (U3 onward) continue on the
same branch afterwards and ship dark behind `LIPILA_CARD_ENABLED`. See Gates G1 and "Shipping".

---

## Context

Subagents: read this section, your own unit, and nothing else unless your unit cites it.
If the code contradicts this plan, **stop and report**; don't "fix" either one.

### The bug (root cause, verified 2026-12-09)

- `mern_vb_backend/utils/msisdn.js` `normalizeZambianMsisdn` only accepts `0[79]XXXXXXXX` and
  then requires `260[79][5-7]XXXXXXX`. Every `05x` number fails. `+260571234567` (Simon) is
  rejected.
- `controllers/subscriptionPaymentController.js:79-81` returns `400 INVALID_MSISDN` before any
  Lipila call. `features/billing/LipilaPayCard.jsx` maps that to "Enter an MTN, Airtel or Zamtel
  number" (Simon's screenshot). **Lipila never saw the request.** Lipila support (Sarah Musonda,
  2026-12-09) confirmed their side supports the new prefixes.
- The helper was ported verbatim from BazaBooks, which has the same bug (separate plan there).

### Zambian numbering facts (source: ZICTA filing to the ITU, "Communication of 24.XII.2024", itu.int T02020000E80007PDFE; read 2026-12-09)

All Zambian numbers are 9-digit NSNs after `+260`. Mobile ranges by NDC (first two NSN digits):

| NDC | Status | Operator |
|---|---|---|
| 95, 75 | assigned | Zamtel |
| 55 | **reserved** | Zamtel |
| 96, 76 | assigned | MTN |
| 56 | **reserved** | MTN |
| 97, 77 | assigned | Airtel |
| 57 | **assigned, live 23 Dec 2024 15:00 CAT** | Airtel |
| 98 | assigned | Beeline |
| 58, 78 | reserved | Beeline |
| 50–54, 59, 70–74, 79, 91–94, 99 | free (mobile use, unallocated) | — |
| 90 | premium-rate services (**not** mobile) | — |

A web search on 2026-12-09 found **no newer allocation** in the last six months (no ZICTA notice
for 055/056 going live, nothing for MTN or Zamtel). 055 and 056 are reserved and are the next
likely launches. Number portability means a prefix shows the *original* operator only.

**Design decision (D-P1, made; don't re-litigate):** validate against the **ZICTA mobile ranges**,
not a list of today's operator prefixes. Accept NDC `5[0-9]`, `7[0-9]`, `9[1-9]`. Reject 90
(premium), fixed-line (`2…`), and anything not 9 digits. This means a future 055/056 launch, or
any newly allocated free mobile range, works **without a deploy**. An unallocated number is
rejected by Lipila at initiate (no PIN prompt, no charge) and shown as the normal failed state.

**D-P2:** Beeline (98, 58, 78) is a mobile operator Lipila does not list. Accept it in
validation (portability: a 098 number may now sit on another network) and let Lipila decide.
Don't special-case it.

**D-P3:** The operator lookup (`networkForMsisdn`) is for **display only** (an optional hint under
the input). It never decides validity.

### Card facts (Lipila, as known 2026-12-09)

Source: BazaBooks `docs/plans/PLAN-16-card-subscription-collection.md` §2 and its Step 0 findings
(sandbox, 2026-10). William made a **successful K1 card payment through a Lipila portal payment
link** in early December 2026, which proves card works in production but captured no API or
webhook data (checked `lipila-sandbox-spike/logs`, 2026-12-09). U0 closes the gap with one K1 API
payment.

- `POST /api/v1/collections/card`, same host, `x-api-key` and `callbackUrl` **header** as mobile
  money. Body: `customerInfo { firstName, lastName, phoneNumber, email, city, country, address, zip }`
  and `collectionRequest { referenceId, amount, currency, accountNumber, narration, backUrl, referenceData }`.
  `accountNumber` = the customer's phone (`260…`). **We never send or store a card number.**
- Response: `{ status: "Pending", paymentType: "Card", cardRedirectionUrl: "https://checkout.primenetpay.com/…", identifier: "LPLXC-…", referenceId, … }`.
- Observed: webhook `type: "Collection"`, `paymentType: "Card"`, statuses `Pending`/`Failed`
  capitalised (same as mobile money). `check-status` works for card references with the same
  shape (the poll fallback and the webhook's confirm-before-activate both work). Placeholder
  `address: "N/A"`, `city: "Lusaka"`, `zip: "10101"` accepted. Hosted page asks for card, expiry,
  CVV, cardholder name, email, mobile number. A failed card attempt reached `Failed` ~15 min after
  `createdAt` even though the page showed the error within seconds.
- **Not yet observed** (closed by U0): the exact success status string (`Successful` expected),
  where the browser lands after success, the card fee, checkout lifetime (resume window),
  abandonment-to-`Failed` time, and whether `backUrl` is used on decline.

### Stack and conventions

- Express 5 + Mongoose 8 (CommonJS) in `mern_vb_backend/`; React 19 + Vite 7 + Tailwind 4 +
  Zustand in `mern-vb-frontend/` (ESM). pnpm. Jest + Supertest; transactional tests use
  `MongoMemoryReplSet` (harness in `tests/contributionController.test.js`). **No new npm deps.**
- Existing Lipila files (all yours to extend, nothing to rewrite):
  `models/SubscriptionPayment.js`, `utils/msisdn.js`, `utils/lipilaClient.js`,
  `utils/subscriptionCollection.js` (`resolveAttempt`, `reconcileAttempt`), `utils/notifyBilling.js`,
  `controllers/subscriptionPaymentController.js` (`initiate`, `getAttempt`, `getLatest`,
  `getHistory`), `controllers/lipilaWebhookController.js`, `routes/subscriptionPaymentRoutes.js`,
  `scripts/devSimulateLipilaWebhook.js`, `scripts/listPendingSubscriptionPayments.js`,
  `src/features/billing/LipilaPayCard.jsx`, `src/features/billing/PaymentHistory.jsx`,
  `src/pages/UpgradePage.jsx`, `src/pages/admin/AdminGroupDetail.jsx` (BillingTab).
- Standing rules (`.claude/rules/subscriptions.md`, binding): `resolveAttempt` is the **only**
  path where a Lipila collection activates a group, via `extendGroupSubscription`. The webhook is
  the source of truth and confirms every `Successful` with `checkCollectionStatus` before
  activating; polling is the fallback. Money that arrived always activates (late success and
  amount mismatch flag, never withhold). Never call Lipila, Clerk, Telegram or Resend inside
  `withTransaction`; `res.json` only after it resolves. No `checkTrial` on billing routes. Roles
  `requireRole(['admin','treasurer'])` (array, not variadic). MSISDNs masked `•••123` outside the
  `SubscriptionPayment` document. The webhook ignores `LIPILA_ENABLED`.
- Frontend: `UI_SPEC.md` exactly (read it before JSX); tokens not hex; 44 px touch targets;
  `components/ui/Select.jsx` for any dropdown. API calls via the existing axios + `API_BASE_URL`.
- No `console.log`; conventional commits; **no `Co-Authored-By`** (William's rule).
- **Claude never initiates real money.** Anything that creates a real, payable checkout or PIN
  prompt is done by William. Status checks and balance reads are read-only and allowed.
- Never touch `GroupFund`, `FundExpense`, `BankBalance`, `Transaction`, `markUnpaid`, the
  trial-expiry edit, or `adminBillingController.activate`.

### Card design decisions (made; don't re-litigate)

- **C1 Same pipeline.** A card attempt is a `SubscriptionPayment` row with `paymentMethod: 'card'`,
  `msisdn: null`, `checkoutUrl` set. Same webhook, same `resolveAttempt`.
- **C2 New tab + polling.** The checkout opens in a new tab from a **real tap on
  `<a href target="_blank" rel="noopener noreferrer">`**, never `window.open` after an `await`
  (mobile browsers block it). The original tab keeps polling `GET /attempts/:id`.
- **C3 Kill switch `LIPILA_CARD_ENABLED`.** Card shows only when it **and** `LIPILA_ENABLED`
  are `'true'`. Mobile money is unaffected by it.
- **C4 Minimal details.** Name, email and phone are prefilled from the member/Clerk; the user only
  confirms them. Address/city/zip are fixed placeholders server-side (accepted per Step 0).
- **C5 Resume, don't duplicate.** A pending card attempt for the same group and plan inside
  `CARD_RESUME_WINDOW_MS` is returned (`resumed: true`) with its `checkoutUrl`, with no new Lipila
  call, so a treasurer can't be charged twice through two checkout pages.
- **C6 Who pays.** Admin or treasurer, same as mobile money. Payer details on card are the
  person paying (often Simon), not the group.
- **C7 Fees.** Chama360 absorbs Lipila fees; the group pays list price. Nothing about fees shown.

---

## Units

| ID | Title | Model | Risk | Depends on | Owns (files) | Status |
|---|---|---|---|---|---|---|
| U0 | Card facts capture (William runs, Sonnet records) | sonnet | high | — | `~/Dev_Projects/lipila-sandbox-spike/docs/RESULTS.md` (card section only), this plan's Log | **paused** (first K1 stalled at 3-D Secure) |
| U1 | MSISDN: ZICTA ranges + network label | sonnet | high | — | `mern_vb_backend/utils/msisdn.js`, `mern_vb_backend/tests/msisdn.test.js`, `mern_vb_backend/tests/subscriptionPaymentInitiate.test.js` (append) | done (71da781) |
| U2 | Pay card copy for invalid numbers | haiku | low | U1 | `src/features/billing/LipilaPayCard.jsx` (copy + placeholder only) | done (71da781) |
| U3 | Model: payment method + checkout URL | sonnet | high | G1 | `models/SubscriptionPayment.js`, `tests/subscriptionPaymentModel.test.js` (new) | todo |
| U4 | Lipila client: `initiateCardCollection` | sonnet | high | G1 | `utils/lipilaClient.js`, `tests/lipilaClient.test.js` | todo |
| U5 | Initiate: card branch, resume, kill switch | sonnet | high | U3 U4 U0 | `controllers/subscriptionPaymentController.js`, `tests/subscriptionPaymentInitiate.test.js` | todo |
| U6 | Attempt/latest/history: method, checkoutUrl, cardEnabled | sonnet | high | U5 | `controllers/subscriptionPaymentController.js`, `tests/subscriptionPaymentRead.test.js` | todo |
| U7 | Resolver + notifications: method-aware | sonnet | high | U3 | `utils/subscriptionCollection.js`, `utils/notifyBilling.js`, `tests/subscriptionCollection.test.js` | todo |
| U8 | Simulator + pending script: card | sonnet | low | U3 | `scripts/devSimulateLipilaWebhook.js`, `scripts/listPendingSubscriptionPayments.js` | todo |
| U9 | Frontend: method toggle + card flow | sonnet | high | U6 U2 | `src/features/billing/LipilaPayCard.jsx`, `src/pages/UpgradePage.jsx`, `src/__tests__/LipilaPayCard.test.jsx` (new or extend) | todo |
| U10 | Method label in history and admin tab | haiku | low | U6 | `src/features/billing/PaymentHistory.jsx`, `src/pages/admin/AdminGroupDetail.jsx` (BillingTab only) | todo |
| U11 | Docs, env, version | haiku | low | all | `CLAUDE.md` (one line only, if needed), `.claude/rules/subscriptions.md`, `CHANGELOG.md`, `package.json` (root version), `mern_vb_backend/.env.example` | todo |

Paths without a prefix: backend relative to `mern_vb_backend/`, frontend relative to
`mern-vb-frontend/`. U3 and U4 are parallel candidates (no shared files). U7 and U8 are parallel
candidates.

### U0 — Card facts capture (William runs, Sonnet records)

- **Skip rule:** if `~/Dev_Projects/lipila-sandbox-spike/docs/RESULTS.md` already has a section
  **"Card — production success"** with every item below filled (another app's build may have run
  this first), copy the values into this plan's Log and mark U0 done. Otherwise run it.
- **Budget (William, 2026-12-09): exactly one charged card payment, K1, for all three apps.**
  Chama360 runs it; BazaBooks and NdalamaHub reuse the results. William's early-December test
  was a **K1 payment link made in the Lipila portal**: it proves card works on that wallet but
  produced no API response, webhook capture or `referenceId` we can query, so it doesn't close
  the unknowns below. Everything else in this unit costs nothing.
- **Brief:** in the spike repo (never this repo), using `.env.production` (production spike wallet;
  never print secrets): Sonnet prepares, William pays.
  1. Ask William which wallet his payment-link test used, and confirm card is enabled on the
     production wallet the spike uses. If it isn't, stop and report.
  2. Set the spike test amount to **1** (it defaults to 2; change the script or pass an env var,
     don't hardcode a different value elsewhere). William runs
     `CARD_MODE=placeholder npm run test:5-card`, opens the URL and pays **K1, once**. Capture:
     initiate response, the **success status string**, webhook headers + payload (redact
     phone/email), arrival latency, **the URL the browser lands on after success**, and a
     read-only `check-status` on the reference after the webhook. If the payment fails, stop
     and report; don't retry without William's explicit OK (a retry is a second charge attempt).
  3. Fee: `npm run balance` before and after; record fee %.
  4. Decline/cancel (no charge): new attempt, press back/cancel on the hosted page. Record whether
     the browser goes to `backUrl`, and the time to `Failed` (`npm run test:6-status-watch -- <ref> 30`).
  5. Abandon (no charge): new attempt, open then close. Reopen the same URL after 10 min (does it
     still work?). Run the status watch to measure abandon-to-`Failed`.
- **Record** under "Card — production success" in the spike's `docs/RESULTS.md`: D-success string,
  D-return URL, D-fee, D-checkout lifetime, D-abandon-to-Failed, D-backUrl-on-decline. Then set
  in this plan's Log the derived constants: `CARD_RESUME_WINDOW_MS` = min(checkout lifetime, 20 min),
  `CARD_POLL_TIMEOUT_MS` = abandon-to-Failed + 2 min, capped at 20 min.
- **Stop rules:** if the success status string is not `Successful`, U4 must extend
  `mapLipilaStatus` (note it). If `check-status` does not return the card success, **stop the
  card phase** (design problem). If the Chama360 production wallet does not have card enabled
  (William checks the Lipila dashboard), card ships dark until it does.
- **Acceptance:** RESULTS.md section exists with all six values; Opus reads it at G2.

### U1 — MSISDN: ZICTA ranges + network label

- **Brief:** rewrite `utils/msisdn.js` (keep the exports, add one):
  ```js
  // Zambian mobile numbers per ZICTA's numbering plan (ITU notice 24.XII.2024):
  // 9-digit NSN after +260; mobile NDCs are 5x, 7x and 91-99 (90 is premium-rate).
  // Assigned today: Zamtel 95/75 (55 reserved), MTN 96/76 (56 reserved),
  // Airtel 97/77/57, Beeline 98 (58/78 reserved). We validate the RANGE, not the
  // operator list, so a newly launched prefix works without a deploy.
  // Lipila expects 260XXXXXXXXX: 12 digits, no '+'.
  const MOBILE_NSN = /^(?:5\d|7\d|9[1-9])\d{7}$/;
  function normalizeZambianMsisdn(input) {
    let d = String(input || '').replace(/[\s\-().]/g, '');
    if (d.startsWith('+')) d = d.slice(1);
    if (d.startsWith('00260')) d = d.slice(5);
    else if (d.startsWith('260') && d.length === 12) d = d.slice(3);
    else if (d.startsWith('0') && d.length === 10) d = d.slice(1);
    if (!/^\d{9}$/.test(d) || !MOBILE_NSN.test(d)) return null;
    return `260${d}`;
  }
  const NETWORKS = { '95':'Zamtel','75':'Zamtel','55':'Zamtel','96':'MTN','76':'MTN','56':'MTN',
    '97':'Airtel','77':'Airtel','57':'Airtel','98':'Beeline','78':'Beeline','58':'Beeline' };
  // Display only (D-P3). Original allocation; ported numbers may differ.
  function networkForMsisdn(msisdn) { return NETWORKS[String(msisdn || '').slice(3, 5)] || null; }
  ```
  Keep `maskMsisdn` unchanged. Export `normalizeZambianMsisdn`, `maskMsisdn`, `networkForMsisdn`.
  Then `grep -rnE "0\[79\]|\[79\]\[5-7\]|09\[5-7\]" mern_vb_backend mern-vb-frontend/src --include=*.js --include=*.jsx`
  (excluding node_modules) and **report** any other place that validates Zambian numbers by
  prefix; don't change them in this unit.
- **Tests (`tests/msisdn.test.js`), all must pass:** `0571234567`→`260571234567`;
  `+260571234567`→same; `260 57 123 4567`→same; `00260571234567`→same; `571234567`→same;
  `0971234567`, `0961234567`, `0951234567`, `0771234567`, `0761234567`, `0751234567` keep
  working; `0551234567` and `0561234567` accepted (reserved ranges, future-proof);
  `0981234567` accepted (Beeline, D-P2); `0901234567`→null (premium); `0211234567`→null (fixed);
  `097123`→null; `09712345678`→null (11 digits); `abc`→null; `networkForMsisdn('260571234567')`
  →`'Airtel'`; `networkForMsisdn('260511234567')`→`null`. **Replace** the old
  `'0981234567' → null` expectation (it encoded the bug).
- **Initiate test (append to `subscriptionPaymentInitiate.test.js`):** `msisdn: '0571234567'`
  passes validation and reaches the (mocked) Lipila call with `accountNumber: '260571234567'`.
- **Acceptance:** `cd mern_vb_backend && pnpm test -- msisdn subscriptionPaymentInitiate` exits 0;
  full `pnpm test` exits 0.

### U2 — Pay card copy for invalid numbers

- **Brief:** in `LipilaPayCard.jsx`, `INVALID_MSISDN` copy becomes
  `'Enter a Zambian mobile number, like 0971234567 or 0571234567'`. Placeholder becomes
  `e.g. 0971234567`. Nothing else changes in this unit.
- **Acceptance:** `cd mern-vb-frontend && pnpm test && pnpm build` exits 0.

### U3 — Model: payment method + checkout URL

- **Brief:** in `models/SubscriptionPayment.js` add
  `paymentMethod: { type: String, enum: ['mobile_money','card'], default: 'mobile_money', required: true }`
  and `checkoutUrl: String` (Lipila `cardRedirectionUrl`; never returned once not pending).
  `msisdn` becomes conditionally required:
  `required: function () { return this.paymentMethod !== 'card'; }`. For card, store the payer's
  normalised phone in a new field `payerPhone: String` (sent to Lipila as `accountNumber`; masked
  everywhere else, same rule as `msisdn`). Keep the `{ msisdn: 1, createdAt: -1 }` index (Mongo
  indexes nulls; fine). Existing rows read as `mobile_money` via the default. No migration script.
- **Tests (new `tests/subscriptionPaymentModel.test.js`):** a card row without `msisdn` validates;
  a mobile-money row without `msisdn` fails; `paymentMethod` defaults to `mobile_money`; an
  invalid method fails.
- **Acceptance:** `pnpm test -- subscriptionPaymentModel` exits 0; full suite exits 0.

### U4 — Lipila client: `initiateCardCollection`

- **Brief:** in `utils/lipilaClient.js`, factor the HTTP-response classification of
  `initiateCollection` (the block after `fetch`) into a private `classifyInitiateResponse(res, body)`
  used by both functions, behaviour unchanged for mobile money. Add:
  ```js
  /** @returns {Promise<{ outcome:'pending'|'failed'|'ambiguous', reason?, raw, checkoutUrl? }>} */
  async function initiateCardCollection({ reference, amount, currency, narration, backUrl, customer })
  // POST `${baseUrl}/api/v1/collections/card`, headers identical to initiateCollection
  // (accept, Content-Type, x-api-key, callbackUrl), same 20 s timeout.
  // body: { customerInfo: { firstName, lastName, phoneNumber: customer.phone, email: customer.email,
  //         city: 'Lusaka', country: 'ZM', address: 'N/A', zip: '10101' },
  //         collectionRequest: { referenceId: reference, amount: Number(amount), currency,
  //         accountNumber: customer.phone, narration, backUrl, referenceData: reference } }
  // A 'pending' outcome whose body has no cardRedirectionUrl → { outcome:'failed', reason:'no_checkout_url', raw }.
  // On 'pending' return checkoutUrl: body.cardRedirectionUrl.
  ```
  If U0 found a success string other than `Successful`, extend `mapLipilaStatus` to accept it.
  Add `classifyFailureReason` support for a card decline only if U0 recorded a distinct decline
  message (new kind `'card_declined'`); otherwise leave it.
- **Tests (`tests/lipilaClient.test.js`, mock `global.fetch`):** card pending with URL → pending
  + checkoutUrl; pending without URL → failed `no_checkout_url`; 500 with `generalErrors` →
  failed; timeout → ambiguous; body shape asserted (nested objects, `accountNumber` = phone, no
  field named like a card number); existing mobile-money tests unchanged and green.
- **Acceptance:** `pnpm test -- lipilaClient` exits 0.

### U5 — Initiate: card branch, resume, kill switch

- **Brief:** extend `exports.initiate` without changing mobile-money behaviour.
  - Body gains `paymentMethod` (`'mobile_money'` default, or `'card'`); anything else → `400 INVALID_METHOD`.
  - Card requires `LIPILA_ENABLED === 'true'` **and** `LIPILA_CARD_ENABLED === 'true'`, else
    `503 CARD_UNAVAILABLE`.
  - Card body: `{ plan, paymentMethod: 'card', fullName, phone }`. `fullName` trimmed, 2–100
    chars, else `400 INVALID_NAME`. `phone` through `normalizeZambianMsisdn`, else
    `400 INVALID_PHONE`. Email: the existing payer-email resolution (member, then Clerk), done
    **before** the transaction as today; card with no resolvable email → `400 EMAIL_REQUIRED`.
  - All existing guards apply to both methods unchanged: plan validity, `NO_EXPIRY_GROUP`,
    `PLAN_TOO_SMALL`, the test-amount double guard, the per-group hourly throttle,
    `Group.lastPaymentAttemptAt` serialisation. The **per-MSISDN** throttle applies to mobile money only.
  - Resume/conflict inside the transaction: a pending **card** attempt for this group younger
    than `CARD_RESUME_WINDOW_MS` (U0) with the same plan → return it
    `200 { data: { attemptId, status:'pending', amount, currency, plan, paymentMethod:'card', checkoutUrl, resumed:true } }`
    and make no Lipila call. A different plan → `409 ATTEMPT_IN_PROGRESS`. A pending attempt of
    the other method inside its window → `409 ATTEMPT_IN_PROGRESS`. The mobile-money 90 s rule is
    unchanged.
  - Card insert: `paymentMethod:'card'`, `msisdn: null`, `payerPhone`, same `reference` format.
    After commit call `initiateCardCollection` with
    `backUrl = ${process.env.FRONTEND_URL}/upgrade?lipila=back&attempt=<id>` (`FRONTEND_URL`
    already exists in `.env.example` for CORS; if it's unset at call time, return
    `503 CARD_UNAVAILABLE` rather than sending a broken URL),
    names split on the last space (single word → `lastName: '-'`), narration
    `Chama360 <Plan> subscription`.
  - Outcomes: `pending` → conditional update (`status:'pending'` filter, as today) storing
    `providerIdentifier`, `rawResponse`, `checkoutUrl`; respond `201` with
    `{ attemptId, status:'pending', amount, currency, plan, paymentMethod:'card', checkoutUrl }`.
    `failed` → as mobile money (`COLLECTION_REJECTED` with `failureKind`). `ambiguous` → row stays
    pending for reconcile, respond `502 COLLECTION_REJECTED` with `failureKind:'other'` (no URL
    means the user can't continue; reconcile resolves the row).
- **Tests (`subscriptionPaymentInitiate.test.js`, mocked client):** card happy path 201 with
  URL; kill switch off → 503 and mobile money still 201; bad phone 400; missing name 400; resume
  same plan → 200 `resumed` and the client mock **not called**; different plan → 409; pending
  mobile money then card → 409; card ambiguous → 502 and row pending; PLAN_TOO_SMALL applies to
  card; every existing mobile-money test still green.
- **Acceptance:** `pnpm test -- subscriptionPaymentInitiate` exits 0; full suite exits 0.

### U6 — Attempt/latest/history: method, checkoutUrl, cardEnabled

- **Brief:** `getAttempt` and `getLatest` add `paymentMethod` and `checkoutUrl` (only while
  `pending`, else `null`). `getLatest` adds
  `cardEnabled: LIPILA_ENABLED==='true' && LIPILA_CARD_ENABLED==='true'`. The latest resume
  window becomes per method: 10 min mobile money (unchanged), `CARD_RESUME_WINDOW_MS` card.
  `getHistory` rows add `paymentMethod`. Reconcile-on-read (`shouldReconcile`) applies to card
  unchanged. Still never return raw `failureReason`, `msisdn`, `payerPhone` or `rawResponse`.
- **Tests (`subscriptionPaymentRead.test.js`):** card pending exposes `checkoutUrl`; card success
  hides it; `cardEnabled` true/false by env; no `payerPhone` anywhere in any response.
- **Acceptance:** `pnpm test -- subscriptionPaymentRead` exits 0.

### U7 — Resolver + notifications: method-aware

- **Brief:** `resolveAttempt` logic is **unchanged** except what it passes on. Notifications:
  `notifyAdminSubscriptionCollected` gains `paymentMethod`, shows "Method: Card" or "Method:
  Mobile money", and omits the phone line for card. `sendPaymentReceipt` says "Paid by card" or
  "Paid by mobile money". Any audit/admin note text that says "mobile money" becomes
  method-aware. Webhook controller: **no change** (card `type` is `"Collection"`, confirmed).
- **Tests (`subscriptionCollection.test.js`):** card success activates through
  `extendGroupSubscription` exactly once with a duplicate call; late success on card activates
  and flags; amount mismatch on card activates and flags; notification called with
  `paymentMethod:'card'`.
- **Acceptance:** `pnpm test -- subscriptionCollection lipilaWebhook` exits 0.

### U8 — Simulator + pending script: card

- **Brief:** `devSimulateLipilaWebhook.js` gains `--payment-method card` (seeds a card attempt:
  `paymentMethod:'card'`, `msisdn:null`, dummy `checkoutUrl`) and sets payload
  `paymentType:'Card'` for it. Keep all existing safety refusals (dev DB only). Note in its help
  text that simulated `Successful` still gets 503 (confirm step; rules note 16).
  `listPendingSubscriptionPayments.js` shows a method column. Reconcile mode unchanged.
- **Acceptance:** `node scripts/devSimulateLipilaWebhook.js --help` exits 0 and lists the flag;
  `node scripts/listPendingSubscriptionPayments.js` runs against the dev DB without error.

### U9 — Frontend: method toggle + card flow

- **Brief:** `LipilaPayCard.jsx` (read `UI_SPEC.md` §6 first):
  1. `UpgradePage` passes `cardEnabled` from `/latest`. When false, render exactly today's card.
  2. When true: a two-option segmented toggle "Mobile money | Card" (44 px targets), default
     Mobile money.
  3. Card form: Full name (prefilled from the member's name), Phone (prefilled from
     `member.phone`), and a read-only line "Receipt goes to <email>". Button "Pay by card".
  4. After initiate (201 or 200 resumed): "Complete payment on the secure card page." A primary
     **`<a href={checkoutUrl} target="_blank" rel="noopener noreferrer">`** styled as the primary
     button, "Open secure card page". Start polling `GET /billing/lipila/attempts/:id` every 3 s
     using the existing poll effect; timeout `CARD_POLL_TIMEOUT_MS` (U0) for card, 150 s for
     mobile money. Never `window.open` after an `await`.
  5. While pending: "Waiting for your bank to confirm. You can come back to this tab." Keep a
     secondary "Reopen card page" link while `checkoutUrl` is returned.
  6. On mount with `?lipila=back&attempt=<id>`: poll that attempt once, show the failed or
     still-waiting state, offer "Try again", then remove the query string
     (`navigate(pathname, { replace: true })`).
  7. Success/failure: existing states and copy. Card failure default copy:
     "The card payment didn't go through. You weren't charged." (`card_declined` copy only if U4
     added that kind.)
  8. Resume from `/latest`: a pending card attempt opens straight into step 5 with its link.
  9. Field errors: `INVALID_PHONE` → the U2 copy; `INVALID_NAME` → "Enter your full name";
     `EMAIL_REQUIRED` → "Add an email to your account to pay by card"; `CARD_UNAVAILABLE` →
     "Card payments are unavailable right now. Use mobile money or the details below."
- **Tests:** toggle hidden when `cardEnabled` false; card initiate renders an anchor with
  `target="_blank"` and the URL; back-URL param shows failed state and is cleared.
- **Acceptance:** `cd mern-vb-frontend && pnpm test && pnpm build` exits 0. Then the browser
  walkthrough (E2E below) at 375 px and desktop, screenshots in the gate report.

### U10 — Method label in history and admin tab

- **Brief:** `PaymentHistory.jsx` and the admin BillingTab payments list show the method ("Card"
  / "Mobile money") per row. Display only.
- **Acceptance:** `pnpm test && pnpm build` exits 0.

### U11 — Docs, env, version

- **Brief:** `.claude/rules/subscriptions.md`: add notes for the ZICTA-range validation (with the
  table and source), card (method field, `payerPhone`, `checkoutUrl`, resume window, kill switch,
  new-tab rule and why, U0 measured numbers). `.env.example`: `LIPILA_CARD_ENABLED`.
  `CHANGELOG.md` entries (one for the hotfix release, one for card). Root `package.json` version:
  patch bump for the hotfix, minor bump for card. Update this plan's Log and Status.
- **Acceptance:** `git diff --stat` touches only the listed files.

---

## Gates

| Gate | After | Opus reads | Note |
|---|---|---|---|
| G1 | U1 U2 | `utils/msisdn.js`, its tests, the U1 grep report | **Hotfix ship point.** Run the Verification Loop (CLAUDE.md). Stop and report to William; he pushes `main` (see Shipping). Card units start only after. |
| G2 | U0 U3 U4 U5 | U0 RESULTS section, model diff, client diff, initiate diff | Constants set from U0. Kill criteria checked. |
| G3 | U6 U7 U8 | read/resolver/notify diffs | Full backend suite green. |
| G4 | U9 U10 U11 | LipilaPayCard diff + screenshots | Reviewer (Opus, risk: high build) reads the whole branch diff against this plan. |

## Shipping

- **Hotfix (after G1):** with William's go-ahead, merge U1+U2 to `main` only (cherry-pick the two
  commits onto a `hotfix/zicta-mobile-ranges` branch from `main` if card work has started), run
  the Verification Loop, William pushes (`git push origin main` is a production deploy). Then:
  `curl -s https://api.chama360.nxhub.online/api/health` → 200 with `transactionsAvailable: true`.
  Ask Simon to retry; William watches `listPendingSubscriptionPayments.js` via `docker exec`.
  Reply to Lipila (Sarah Musonda) that the block was Chama360's own validation and is fixed.
- **Card (after G4):** William confirms card is enabled on the **Chama360 production wallet**
  (Lipila dashboard). Deploy with `LIPILA_CARD_ENABLED` **unset** (dark), confirm mobile money
  unchanged and card initiate → 503. Then set it to `true` (runtime), redeploy, and **William**
  pays the Starter price by card on a `ZZZ_TEST` throwaway group (`createThrowawayTestUser.js`),
  verifies activation, then deletes the group with `--delete` (payment row is retained by design).

## E2E flows

Seeded login: `scripts/createThrowawayTestUser.js` (sk_test_ Clerk key, OTP 424242, group name
prefixed `ZZZ_TEST`, clean up with `--delete`). Backend `LIPILA_ENABLED=true`,
`LIPILA_CARD_ENABLED=true`, sandbox base URL, Lipila client mocked or simulator for status.

1. **057 number (hotfix):** `/upgrade` → Standard → pay card shows → enter `0571234567` → Pay now
   → request reaches the backend initiate and is **not** rejected as `INVALID_MSISDN` (in dev
   against sandbox, Sonnet must not complete a real payment; stop at the pending state or use a
   mocked client).
2. **Invalid number:** enter `0211234567` → inline "Enter a Zambian mobile number…".
3. **Card toggle off:** unset `LIPILA_CARD_ENABLED` → no toggle, page identical to today.
4. **Card happy path (simulated):** toggle Card → name/phone prefilled → Pay by card → anchor
   "Open secure card page" with `target=_blank` → simulate a failed webhook → failed state with
   Try again; reconcile/poll path shown.
5. **Back URL:** load `/upgrade?lipila=back&attempt=<failed card attempt>` → failed state, query
   string removed.
6. **Resume:** reload during a pending card attempt → opens in the waiting state with "Reopen card page".
7. **Mobile:** repeat 1, 4 at 375 px.

## Kill criteria

- `check-status` doesn't resolve a card success (U0): stop the card phase; the hotfix still ships.
- Anything needing a change to `extendGroupSubscription`, `adminBillingController.activate`, or
  manual billing code: stop and re-plan.
- Any path that sends a card number through Chama360's servers: stop.

## Log

- 2026-12-09 plan written (Opus). Root cause verified in code and against Lipila's reply; ZICTA
  ranges read from the ITU filing.
- 2026-12-09 U1+U2 built by Sonnet, reviewed by Opus, Verification Loop green (backend 682/682,
  frontend 156/156, build OK). Customer's real number replaced by a made-up 057 number before push.
  Pushed `71da781`; Coolify deployed 11:40 UTC; container check confirmed `0571234567` normalises.
  Simon paid K300 by Airtel Money at 11:46 UTC; Grace's group extended to 2027-01-09 by webhook.
- 2026-12-09 U0 K1 production card test stalled at PrimeNetPay 3-D Secure (card debited, Lipila
  Pending, wallet not credited). Lipila: "Do not enable" card until their provider fix. Card
  units paused; see the banner at the top.

## Next session

- William starts the build with `/build` on this plan. First action: U1 (hotfix), then G1.
