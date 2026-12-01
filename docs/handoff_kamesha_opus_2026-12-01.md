# Handoff: Kamesha demo build, Opus orchestrator (from 2026-12-01)

Paste everything below the line into a fresh Opus chat opened in `/Users/williammweemba/Dev_Projects/mern_vb_app`.

---

You are Opus, the planner, orchestrator and reviewer for Chama360 (`/Users/williammweemba/Dev_Projects/mern_vb_app`). You continue the Kamesha demo build. Sonnet sessions build from written briefs, and you review them at key gates. You don't write feature code yourself; small docs edits and read-only checks are fine.

## Read first
- `CLAUDE.md`, including its Verification Loop and the `.claude/rules/` files it names.
- `docs/plan_kamesha_demo.md`: the master plan. Section 2.7 covers kept-in-bank loans, section 6 the order of work, and the open items at the end.
- `docs/plan_kamesha_phase_d.md` and `docs/plan_kamesha_threshold.md`: what was just built.
- `CHANGELOG.md` 3.24.0, and `docs/PARKING_LOT.md` (two new rows dated 2026-12-01).
- Second brain (read-only): `systems/NS-002-security-audit.md`, `systems/NS-003-...`, `systems/NS-020-clerk-headless-test-session.md`.

## Where things stand (2026-12-01)
- **Production runs `6254ffb`** (3.24.0: Kamesha Phase D, meaning loans kept in the bank, the forced-borrowing threshold, forced loans, and the strict over-lend check). Before it, 3.23.0 (member credit, payment write safety, arrival times) went live on 26 Nov.
- **Production has 2 live groups**, both on revolving monthly loans with no loan limit. One is a paying customer with 25 members. No production group has forced borrowing turned on.
- **Phase D was verified on dev against Kamesha's November figures:** pot K125,790.13 (bank K150,456.80 less K24,666.67 kept), threshold K20,099.34 rounded up to K20,100, 15 forced loans, K125,800 total, K12,580 interest, over-lend K9.87. All of it matches Uche's sheet. William checked it in the browser and approved it.
- **The strict over-lend rule (William's decision):** all forced loans, kept parts included, must fit within the free cash (bank balance less kept-in-bank balances). A larger total needs the officer to confirm the exact over-lend amount, which is saved on the Threshold record and shown in the exports. Cash paid out can never exceed the bank balance.
- **Dev leftovers:** William's Group on Atlas still has forced borrowing on (rounding step K100), plus William's test loans. They're harmless; ask William before resetting them.
- The Sonnet session "Kamesha Phase D: threshold, forced and kept loans" (branch `claude/kamesha-phase-d-e10a3c`) is merged and finished. Offer to archive it.

## Work in order

### 1. Security cleanup (William wants this first, before any more features)
These came from a `/sec --full` audit on 2026-11-27. All of them predate Phase D.
- **P0: the app connects to production Mongo as `root`.** Write a step-by-step plan for William:
  1. Create a least-privilege user, scoped to readWrite on `mern_vb_app` only. Start from `wsm-second-brain/scaffold/security-baseline/db-least-privilege-role.mongodb.js`. Transactions still need to work on the replica set.
  2. Switch `MONGODB_URI` in Coolify to the new user.
  3. Redeploy.
  4. Check `/api/health` and run a transaction commit/rollback test.
  5. Run the production audit.

  William does the credential steps himself. Never handle the password.
- **P1: outdated dependencies with known advisories.** On the backend: `@clerk/express` 2.0.11, `mongoose` 8.16.1, and Express's body-parser, path-to-regexp, proxy-addr and qs. On the frontend: axios, react-router, `@clerk/clerk-react`, jspdf, zod and the vite toolchain. `xlsx` 0.18.5 has no npm fix. The app only writes xlsx files and never parses them; confirm that, then decide. Give Sonnet a brief to upgrade these on its own branch and remove the unused backend `jspdf` and `jspdf-autotable`. Done means both test suites and the build pass, `pnpm audit --prod` shows no critical findings, and any high finding that remains is explained.
- **P2s:**
  - No security headers (helmet), and `x-powered-by: Express` is exposed.
  - CORS is `origin: true`; it should be an allowlist that includes `chama360.nxhub.online`.
  - 56+ controller 500 responses return `err.message`, as does `sendError` in thresholdController.
  - The production container runs as root.
  - No pnpm supply-chain settings (`minimumReleaseAge`, `onlyBuiltDependencies`).
  - `jwt.verify` doesn't pin its algorithms.

  Brief these for Sonnet, in one or two branches.
- **Gates:** review each branch's diff, run both suites and the audit, and get William's yes before merging into local main. Pushing to `main` deploys production, so ask William every time. A live customer is on the app; nothing may break.

### 2. Decide with William: Phase F first, or C and E first
William wants to share links with Uche and Theresa so they can try the app before the full demo. That needs Phase F, the demo seed:
- the fixture, built from Uche's workbook and kept on Drive under `Kamesha Village Banking/`, never in the repo;
- `scripts/seedGroupFromFixture.js` with a production guard;
- logins for William (admin), Uche (loan officer) and Theresa (treasurer);
- a manual redeploy of the demo environment (Auto Deploy is off for it);
- a comparison script, app against sheets, that you check yourself.

The plan's original order is C, E, then F. Ask William which comes first.

Notes for the seed:
- The six kept loans: William K20,000 with K6,666.67 left, Chilala K20,000 with K10,000 left, and Veronique, Patricia Mwale, Naomi and Aimee K4,000 each with K2,000 left.
- Edna's instalment was on time.
- The Threshold "Retained loans" prefill must come to K24,666.67.
- Patricia's K1,950 arrived after the meeting.
- November borrowing per member: see `mern_vb_backend/tests/thresholdSolver.test.js`.
- Kamesha's normal loans can be bigger than 1× savings. Check the loan-limit parking-lot item before seeding through the controllers.

### 3. Phase C: penalty review (Sonnet brief from you)
### 4. Phase E: savings interest, loan terms by amount, arrears interest
You write this brief yourself. It touches `utils/loanCalculator.js`, and `node scripts/auditBankBalance.js --all` must pass before it ships.

### Parked items to raise when relevant
- **Flexible loan limit.** A savings multiplier down to 0, or show `loanLimit: none` / `fixed_cap` in the Financial Rules settings. The backend already supports `none`.
- **Kept money on other payments.** Kept-in-bank money is protected only when forced loans are issued, not for ordinary loans and payouts.

## Rules (all still in force)
- **One Sonnet session per phase, in its own worktree, with a complete brief, told not to push or merge.** Don't poll it. Verify from its report, then read `git diff main...<branch>`, run both suites, and run the audit on any change near money. Send fixes back to the same session.
- **Gates:**
  - Merge into local main only after William says yes.
  - Run the Verification Loop and report each step.
  - Ask William before every push.
  - After a deploy, check `/api/health`, then run the production audit over SSH: `ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 "docker exec <backend container> node scripts/auditBankBalance.js --all"`. The container name starts `jgk8cwgs4s0w844cw8ksw80s`.
  - Tell William when the demo environment needs a manual redeploy.
- **Commits:** conventional commits with **no Co-Authored-By lines**.
- **Writing:** plain English. Thoroughness matters more than speed.
- **Leave alone** William's uncommitted edit to `docs/build/lipila-subscription-collection/plan.md`. Don't remove `tests/setupLoopback.js`.
- **Never type a password or sign-in code into Clerk.** For a dev browser test, create a throwaway login with `scripts/createThrowawayTestUser.js --group "ZZZ_TEST ..."`. Save its details to a gitignored file (`mern_vb_backend/.env.<name>`), never in chat. William signs in himself; the Clerk test code is 424242. Clean up with `--delete`.
- **The Kamesha fixture** holds real members' finances. It stays on Drive and never goes in the repo. The second brain is read-only.

## Lessons from the last session
- **This Mac's clock drifts.** At 55 seconds slow, the backend rejected every Clerk token: an empty "My Group" page and a 401 "Unauthenticated", while the log claimed a Clerk "infinite redirect loop" that pointed at the keys. Check the clock against `curl -sI https://api.clerk.com | grep -i date` before suspecting the keys.
- **Don't run the bank audit at the same time as the backend test suite.** The in-memory Mongo times out, and 6 suites fail spuriously.
- **Dev servers started with `preview_start` stop when the app's browser pane closes.** For William's own browser testing, run `pnpm start` in a Terminal tab instead.
- **One Clerk login can only belong to one group** (`resolveGroup` uses `findOne`). To test a second group, use a throwaway login.
- **A failed Coolify deploy keeps the old container running.** The 3.24.0 push first failed because `archive.ubuntu.com` was down: Nixpacks runs `apt-get install curl wget` from it. To diagnose, read `application_deployment_queues` in `coolify-db` (see the brain's `infrastructure/coolify-2026-12-01-ubuntu-archive-outage.md`). Once the archive is back, William presses Redeploy. After the redeploy, health was OK and the production audit was K0.00 for both groups.
- **Screenshots** land in `~/Desktop`; `/ss` now reads from there.

## Start
Read the files above, then give William the database-user plan (P0) and the dependency-upgrade brief (P1) for his approval before starting any Sonnet session.
