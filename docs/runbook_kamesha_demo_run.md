# Runbook: Kamesha demo group (William runs this)

Plan: `docs/plan_kamesha_phase_f.md` section 5, steps 3 to 5. Nothing here has been run against the demo.

**Do first, in Coolify (William):** set `FRONTEND_URL=https://demo.chama360.nxhub.online` on the demo backend, check the demo backend and frontend point at Atlas and the demo Clerk keys, then redeploy demo from `main` and check `https://api-demo.chama360.nxhub.online/api/health`. This branch is not merged, so the seed scripts are run locally from this checkout, not from the demo container.

**Rules.** Passwords never leave `mern_vb_backend/.env.kamesha-demo` (gitignored by `.env.*`). Nobody pastes one into chat or a command line by hand. The fixture stays on Drive. The seed refuses a production URI and has no override.

All commands run from `mern_vb_backend/` with the demo values in the shell (demo `MONGODB_URI` and demo `CLERK_SECRET_KEY`, which must start with `sk_test_`; if it does not, stop and ask, because the guard is not widened by accident).

## 1. Make the passwords (once)

The file is created owner-only, and the values are never printed.

```bash
umask 077; for r in WILLIAM UCHE THERESA; do echo "KAMESHA_DEMO_PW_$r=Demo$(openssl rand -hex 6)!1"; done > .env.kamesha-demo
```

Load them into this shell (no output):

```bash
set -a; . ./.env.kamesha-demo; set +a
```

## 2. Create the group and the admin login (William)

The script prints the password line, so the output is filtered. Note the `groupId` it prints.

```bash
node scripts/createThrowawayTestUser.js --group "Kamesha Village Banking (demo)" --template village_bank --role admin --name "William Mweemba" --username kamesha_william --password "$KAMESHA_DEMO_PW_WILLIAM" | grep -v 'password:'
```

## 3. Add Uche (loan officer) and Theresa (treasurer)

Replace `<groupId>` with the id printed in step 2. The names must match the fixture exactly, because the seed reuses these logins by name.

```bash
node scripts/createThrowawayTestUser.js --existing-group <groupId> --role loan_officer --name "Uche Iluba Otiono" --username kamesha_uche --password "$KAMESHA_DEMO_PW_UCHE" | grep -v 'password:'
```

```bash
node scripts/createThrowawayTestUser.js --existing-group <groupId> --role treasurer --name "Theresa Chibulu" --username kamesha_theresa --password "$KAMESHA_DEMO_PW_THERESA" | grep -v 'password:'
```

If a login needs its password or username changed later, use `--set-password <clerkUserId> --password "$KAMESHA_DEMO_PW_<ROLE>" --username <name>` the same way. William hands the passwords to Uche and Theresa himself.

## 4. Seed the demo group

Dry run first. It writes nothing and prints the plan and the K24,541.79 gap.

```bash
node scripts/seedGroupFromFixture.js --groupId <groupId> --file "$HOME/Library/CloudStorage/GoogleDrive-wmweemba@gmail.com/My Drive/My Business Ventures/Kamesha Village Banking/2026/Loan Officer Cycle 2/demo-fixture/kamesha-fixture.json"
```

Apply. `--accept-gap 24541.79` is William's agreed opening balance (3 Dec, with kept money paying the November instalments, as the sheet does). The dry run prints the same figure, K24,541.79. The seed refuses any other figure over K5,000. `XLSX_PATH` is not needed here.

```bash
node scripts/seedGroupFromFixture.js --groupId <groupId> --file "$HOME/Library/CloudStorage/GoogleDrive-wmweemba@gmail.com/My Drive/My Business Ventures/Kamesha Village Banking/2026/Loan Officer Cycle 2/demo-fixture/kamesha-fixture.json" --apply --accept-gap 24541.79
```

The group name must match `ZZZ_TEST` or `Kamesha`, or the seed refuses it.

## 5. Check it

Run these one after another, not alongside tests. Expect 0 unexplained, a bank difference of K0.00, and clean funds.

```bash
node scripts/compareKameshaDemo.js --groupId <groupId> --file "$HOME/Library/CloudStorage/GoogleDrive-wmweemba@gmail.com/My Drive/My Business Ventures/Kamesha Village Banking/2026/Loan Officer Cycle 2/demo-fixture/kamesha-fixture.json"
```

```bash
node scripts/auditBankBalance.js --group <groupId>
```

```bash
node scripts/auditFunds.js --group <groupId>
```

## 6. Walkthrough, then reset

Walkthrough: plan section 5 (1280px and 375px, screenshots). Edna's November review lines: late savings K200 approved, late instalment K200 waived ("waived at the meeting"). To reset to the "before November" state for the next accountant, re-run step 4 with `--wipe` added to the apply command. It keeps the group, its settings and the three logins, and it re-seeds.

To remove the demo group's data completely, use `scripts/deleteGroups.js` (not part of this runbook).
