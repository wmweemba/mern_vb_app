# Plan: security cleanup (from the 2026-11-27 `/sec --full` audit)

Written 2026-12-01 by the Opus orchestrator. Every finding here predates Phase D. A paying 25-member group is live, so each step must leave the app working.

Order: P0 (database user) → P1 (dependency upgrades) → P2s (hardening). P0 is William's own ops work. P1 and P2 go to Sonnet sessions on their own branches.

---

## P0: stop connecting to production Mongo as `root`

**Why it matters.** The API's `MONGODB_URI` logs in as the Mongo root user. Anyone who gets that string (a leaked env var, an RCE in a dependency) can read every database on the instance, create users, and change replication. A user with `readWrite` on `mern_vb_app` only limits the damage to this app's data.

**What I checked in the code.** Nothing the app runs needs more than `readWrite`:
- `utils/assertReplicaSet.js` sends `hello`, which needs no privilege.
- Mongoose index builds use `createIndex`, which `readWrite` includes.
- No code uses change streams, `listDatabases`, `dropDatabase`, `collMod`, or another database.
- `scripts/utils/productionGuard.js` spots production by the container hostname, not the user, so it keeps working.
- Coolify's scheduled backups to R2 use Coolify's own root credentials, not the app's URI, so they are unaffected. Check the next backup succeeds anyway.

**New helper:** `mern_vb_backend/scripts/checkDbUser.js`. It reads the app's own `MONGODB_URI` and prints the logged-in user and roles. It runs one transaction that commits and one that rolls back, then tries to read the `admin` database, which should be refused. It uses only a scratch collection, `zz_txn_probe`, and drops it at the end. Run it from your Mac. It streams into the container over stdin, so it doesn't need deploying first.

### Steps (William runs every credential step; Claude never sees the password)

Do this in a quiet hour (evening Zambia time). The redeploy causes a few seconds of downtime.

**0. Baseline (optional, recommended).** Run the probe against the current root connection to confirm the commands work end to end:
```bash
ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec -i $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node -' < mern_vb_backend/scripts/checkDbUser.js
```
Expect `User: root@admin`, a `WARNING: roles beyond readWrite` line, `Admin DB: READABLE`, and `RESULT: FAIL`. That FAIL is the problem this plan fixes.

**1. Generate a password on your Mac.** Use a URL-safe one so it needs no escaping in the URI:
```bash
openssl rand -base64 32 | tr -d '/+=' | cut -c1-32
```
Save it in your password manager as "Chama360 prod Mongo app user".

**2. Copy the current `MONGODB_URI`.** It's on the API service in Coolify, under Environment Variables. Save the full string in your password manager as "Chama360 prod Mongo URI (root, rollback)". This is your way back.

**3. Create the user.** Open mongosh in the production Mongo container as root. `-p` with no value makes it prompt, which keeps the root password out of shell history:
```bash
ssh -t -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec -it bw0k4sgwsw8kkkg4skkc8ksw mongosh -u root -p --authenticationDatabase admin'
```
(If the root username in Coolify isn't `root`, use that one.) Then, in mongosh:
```js
use mern_vb_app
db.createUser({
  user: "chama360_app",
  pwd: passwordPrompt(),            // paste the password from step 1 when asked
  roles: [{ role: "readWrite", db: "mern_vb_app" }],
})
db.getUser("chama360_app")          // roles must list ONLY readWrite on mern_vb_app
```

**4. Test the new user before touching the app.** In the same container, log in as the new user (it prompts for the password):
```bash
ssh -t -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec -it bw0k4sgwsw8kkkg4skkc8ksw mongosh "mongodb://localhost:27017/mern_vb_app?authSource=mern_vb_app&directConnection=true" -u chama360_app -p'
```
```js
db.groups.countDocuments()                                   // a number, not an auth error
db.getSiblingDB("admin").system.users.findOne()              // must fail: "not authorized"
db.zz_txn_probe.insertOne({ setup: 1 })
const s = db.getMongo().startSession()
s.startTransaction(); s.getDatabase("mern_vb_app").zz_txn_probe.insertOne({ t: "commit" }); s.commitTransaction()
s.startTransaction(); s.getDatabase("mern_vb_app").zz_txn_probe.insertOne({ t: "rollback" }); s.abortTransaction()
db.zz_txn_probe.countDocuments({ t: "commit" })               // 1
db.zz_txn_probe.countDocuments({ t: "rollback" })             // 0
db.zz_txn_probe.drop()
```
Stop here if any line differs. Nothing in the app has changed yet.

**5. Build the new URI.** Start from the root URI you saved in step 2 and change only three things:
- the username, to `chama360_app`;
- the password, to the one from step 1;
- `authSource=admin` (if present), to `authSource=mern_vb_app`. If there is no `authSource`, add `authSource=mern_vb_app`.

Keep the host (`bw0k4sgwsw8kkkg4skkc8ksw:27017`), the `/mern_vb_app` path and every other parameter (such as `replicaSet=rs0`) exactly as they are. If the root URI has no `/mern_vb_app` path, ask before guessing. The database name decides where Mongoose reads and writes.

**6. Switch and redeploy.** In Coolify, on the API service, set `MONGODB_URI` to the new string and press Redeploy. Only the backend API service changes. The demo environment uses Atlas and isn't touched.

**7. Verify.** Claude can run all of this read-only from here once you say the deploy finished:
```bash
curl -s https://api.chama360.nxhub.online/api/health
```
Expect `"status":"ok"`, `"replicaSet":"rs0"` and `"transactionsAvailable":true`.
```bash
ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec -i $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node -' < mern_vb_backend/scripts/checkDbUser.js
```
Expect `User: chama360_app@mern_vb_app`, `Roles: readWrite@mern_vb_app`, Commit OK, Rollback OK, Admin DB refused, and `RESULT: PASS`.
```bash
ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node scripts/auditBankBalance.js --all'
```
Expect the same per-group figures as the last audit (K0.00 for both groups on 2026-12-01).

Last, sign in to the live app and open a page or two (a read-only check, no payments).

**Rollback.** If health shows `disconnected`, the API returns 502, or the probe fails, set `MONGODB_URI` back to the saved root string and redeploy. Note that `server.js` logs a failed connection but doesn't exit, so a wrong password shows up as a running container that never listens. You'll see it as a 502 or a health failure, not a failed deploy.

**Afterwards.**
- Record the app user in `.claude/rules/database-ops.md` (Claude's job).
- Root stays for admin work only. Rotating the root password is a separate, optional step: it lives in the Coolify-generated compose file, and Coolify's backups use it.
- Optional, low priority: check that the Atlas dev user isn't an Atlas admin.

---

## P1: dependency upgrades (Sonnet brief)

**Current `pnpm audit --prod` (2026-12-01):** backend 59 findings (5 critical, 17 high); frontend 171 (5 critical, 84 high). The frontend count is inflated: Vite, Tailwind and vite-plugin-pwa sit in `dependencies`, so build tooling counts as production. Those packages never reach the browser.

High and critical findings by package:
- **Backend:**
  - `@clerk/express` (→ ≥2.1.6, which pulls `@clerk/backend` and `@clerk/shared` forward);
  - `mongoose` (→ ≥8.24.7, same major);
  - `express` transitive `body-parser` (≥2.4.0), `path-to-regexp` (≥8.4.0) and `proxy-addr` (≥2.0.8);
  - `jsonwebtoken` transitive `jws` (≥3.2.3);
  - `jspdf` (unused, so remove it).
- **Frontend:**
  - `jspdf` (→ ≥4.2.1, a major bump that our PDF exports use; `jspdf-autotable` must stay compatible);
  - `axios` (≥1.16.0);
  - `react-router(-dom)` (≥7.18.5);
  - `@clerk/clerk-react` (≥5.61.6);
  - `zod` (≥4.6.6);
  - `vite` (≥7.3.7), plus toolchain transitives (rollup, tar, minimatch, picomatch, postcss, nanoid, browserslist and others);
  - `xlsx` (no npm fix; see below).

**`xlsx` decision (confirmed write-only).** `src/lib/export.js` calls only `utils.json_to_sheet`, `utils.book_new`, `utils.book_append_sheet` and `writeFile`. Nothing calls `XLSX.read` or parses an uploaded file. The known `xlsx` 0.18.5 advisories (prototype pollution and ReDoS) are on the parse path, so we're not exposed. **Recommendation:** keep 0.18.5 and record it as an accepted risk in the PR and the CHANGELOG. Revisit if we ever import spreadsheets. The alternative is SheetJS's own CDN build (0.20.x, which fixes it), but that installs from a tarball URL outside npm, which needs William's yes.

**Found while checking (decision needed):** the backend still has export endpoints the frontend never calls:
- `GET /api/loans/export/pdf` uses `pdfmake`. It breaks the "never add backend PDF routes" rule.
- `GET /api/loans/export`, `/api/transactions/export` and `/api/savings/export` use `json2csv@6.0.0-alpha.2`.
- `transactionController.js` has a stray `require('jspdf-autotable')`.
- `pdfkit` isn't imported anywhere.

**Recommendation:** remove the four dead routes, their controller functions, and the packages `pdfmake`, `pdfkit`, `json2csv`, `jspdf` and `jspdf-autotable` from the backend in the same branch. Less code, fewer advisories. All exports are frontend-only by rule.

### Brief for the Sonnet session (branch `claude/security-deps`, own worktree)

> You are upgrading dependencies in Chama360 (`mern_vb_app`) to clear known security advisories. A paying customer is live, so nothing may break. Read `CLAUDE.md` and `docs/plan_security_cleanup.md` (P1) first. Work in your own worktree on branch `claude/security-deps`. **Do not push, merge, or touch `main`.** Commit with conventional commits and no Co-Authored-By lines. Leave `docs/build/lipila-subscription-collection/plan.md` and `mern_vb_backend/tests/setupLoopback.js` alone.
>
> **Backend (`mern_vb_backend`):**
> 1. Upgrade `@clerk/express` to the latest 2.x, `mongoose` to the latest 8.x (not 9), `express` to the latest 5.x, and `jsonwebtoken` to the latest 9.x. Refresh the lockfile so `body-parser`, `path-to-regexp`, `proxy-addr`, `jws` and `qs` resolve to fixed versions. Use `pnpm.overrides` only if a parent still pins a vulnerable version, and say why in the commit.
> 2. Remove the dead export endpoints:
>    - routes: `GET /loans/export`, `GET /loans/export/pdf`, `GET /transactions/export`, `GET /savings/export`, and the commented-out savings PDF route;
>    - their controller functions;
>    - the `pdfmake` fonts block and the `require('jspdf-autotable')` line.
>
>    First grep the frontend (`src/`), the backend tests and `scripts/` to confirm nothing calls them. If anything does, stop and report.
> 3. Uninstall `jspdf`, `jspdf-autotable`, `pdfmake`, `pdfkit` and `json2csv` from the backend.
>
> **Frontend (`mern-vb-frontend`):**
> 4. Upgrade:
>    - `axios`, `react-router-dom`, `@clerk/clerk-react` and `zod`: latest within their current majors;
>    - `vite`: latest 7.x, with `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss` and `vite-plugin-pwa` to compatible versions;
>    - `jspdf`: 4.x, with `jspdf-autotable` at a version that supports jspdf 4.
>
>    Read jspdf's 4.0 release notes. Check every `jsPDF`/`autoTable` call in `src/lib/export.js` against them, and fix any API changes.
> 5. Leave `xlsx` at 0.18.5. It's an accepted risk because the app only writes files.
> 6. Run `pnpm update` for remaining transitive fixes (tar, minimatch, picomatch, rollup, postcss and the rest). Do not move React or Tailwind to a new major.
>
> **Done means:**
> - `cd mern_vb_backend && pnpm test` passes in full. Never run it at the same time as anything else that uses Mongo.
> - `cd mern-vb-frontend && pnpm test` and `pnpm build` pass.
> - `pnpm audit --prod` in both folders shows **no critical findings**. Every remaining high finding is listed in your report with the package, the path, and why it stays (for example: xlsx, write-only; or build-time only, never shipped).
> - A PDF and an Excel export still produce files. Run the export unit tests, and render one PDF in a quick node or jsdom check, or say plainly that you couldn't.
> - A console.log sweep of `controllers`, `utils`, `routes` and `src` shows nothing new.
>
> Report: the before and after versions of each package, before and after audit counts, test and build output summaries, every code change made for an API break, and anything you weren't sure about.

---

## P2: hardening (Sonnet brief after P1 merges, branch `claude/security-hardening`)

All in the backend, in one branch, except the Dockerfile and pnpm settings, which can share it.

1. **Security headers.** Add `helmet` with defaults suited to a JSON API (CSP off for the API, since it serves no HTML), and `app.disable('x-powered-by')`.
2. **CORS allowlist.** Replace `origin: true` with an allowlist from an env var (`CORS_ORIGINS`, comma-separated). The production value includes `https://chama360.nxhub.online`, plus the demo frontend origin and `http://localhost:5173` in dev. Webhooks (Clerk/svix, Lipila) are server-to-server, so CORS doesn't affect them, but test them anyway. Add the new variable to `.env.example`. **William must set `CORS_ORIGINS` in Coolify (production and demo) before that deploy**, or the browser app breaks.
3. **No `err.message` in 500 responses.** Add a shared helper that logs the full error on the server and returns a generic message with status 500. Apply it to every controller 500 (56+ sites) and to `sendError` in `thresholdController`. Keep deliberate 4xx validation messages as they are, since users read those. Tests that assert on 500 bodies will need updating.
4. **Container runs as root.** Coolify builds with Nixpacks, so there's no Dockerfile in the repo. Options: add a Dockerfile with a non-root `USER`, or set Coolify's Nixpacks user. This needs a decision and a careful first deploy. If anything is unclear, brief it as a separate step.
5. **pnpm supply-chain settings.** Add `minimumReleaseAge` (for example 4320 minutes, which is 3 days) and an explicit `onlyBuiltDependencies` list (`mongodb-memory-server`, `esbuild` and whatever else genuinely needs a build script) to `pnpm-workspace.yaml` or `.npmrc` at each package root. Check that a clean install still works.
6. **Pin JWT algorithms.** In `inviteController.js`, call `jwt.verify(token, INVITE_SECRET, { algorithms: ['HS256'] })` and sign with an explicit `algorithm: 'HS256'`. Add a test showing a token signed with another algorithm is rejected.

The gates for both briefs: Opus reviews the diff, both suites pass, William says yes before merging into local main, and William says yes before every push.

---

## Mongoose 9 release checks (added 2026-12-31)

Mongoose 9.13.7 / mongodb driver 7.9.1 clears the last backend production advisories. The driver's own constants (`MIN_SUPPORTED_SERVER_VERSION`, `MAX_SUPPORTED_SERVER_VERSION`) allow MongoDB **4.4 to 9.0**, and it needs **Node 20.19.0 or later**. Neither production version is recorded in this repo, so confirm both before merging to `main`. Dev Atlas is MongoDB 8.0 and passed.

**1. MongoDB server version** (no login needed; expect 4.4 or higher):
```bash
ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec bw0k4sgwsw8kkkg4skkc8ksw mongod --version'
```

**2. Node version in the API container** (expect v20.19.0 or higher):
```bash
ssh -i ~/.ssh/hetzner_coolify root@78.47.128.95 'docker exec $(docker ps --format "{{.Names}}" | grep "^jgk8cwgs4s0w844cw8ksw") node -v'
```
If it is lower, set the Node version in Coolify first (for Nixpacks, the `NIXPACKS_NODE_VERSION` variable on the API service), redeploy the current `main`, and check again. Do not merge until it passes.

**3. After the deploy:** `curl -s https://api.chama360.nxhub.online/api/health` must show `transactionsAvailable: true`. Then run `scripts/checkDbUser.js` (P0, step 0) for a real commit and rollback, and `scripts/auditBankBalance.js --all`.

**Rollback:** revert the Mongoose 9 commit and redeploy. It changes no stored data or schema, so 8.24.15 reads the same database.
