# Demo account and session release procedure

This procedure is not approved. Do not run it, do not rotate secrets, and do not move production traffic until the owner accepts it.

## What is already true

Production Cloudflare worker `digiwhiteboard` has an `ADMIN_SESSION_SECRET` secret binding. `ADMIN_PASSWORD` is not set there. The hard-coded session signing fallback in git is therefore not the key production uses today. This pull request removes that fallback. Shipping the code does not change the live signing key and does not sign anyone out.

Demo login is rejected in production, including on Cloudflare when no `VERCEL_*` variables are present and `ENVIRONMENT=production`. Sessions are signed cookies (`fitdog_admin_session`), not database rows. There is no session table to update.

## Live demo accounts (read on 2 Dec 2026, Pacific)

Nine addresses are in the application list. Eight rows exist and are `active`. `demo@demo.com` has no row.

| Email | Id | Role | Login events |
| --- | --- | --- | --- |
| demo-admin@demo.com | `ed44a29c-6717-4f90-9be5-c5e7d84f3672` | manager_admin | 0 |
| demo-frontdesk@demo.com | `3c90199d-ff6a-4837-bcc8-665875ebb498` | front_desk_coordinator | 0 |
| demo-groomer@demo.com | `b829e680-43a8-40f8-af97-76cf702e8406` | groomer | 0 |
| demo-handler@demo.com | `70196601-fc72-4b4a-8695-c43920ecac84` | daycare | 1 |
| demo-management@demo.com | `15aaa463-da7a-4c69-a29b-f3f70c47bc04` | assistant_manager | 0 |
| demo-super@demo.com | `4799a089-2e88-42e6-bc62-a3bcb9cef7bc` | owner_admin | 0 |
| demo-teamlead@demo.com | `713811cd-7135-4212-bb3d-338cd6352679` | team_leader | 0 |
| demo-trainer@demo.com | `a083a951-06b6-49d4-82f6-4e8a6c5582b7` | trainer | 0 |

Thirteen other login-event rows have a `@demo.com` email and a null user id. No password hashes were read. The old published verifier matches 8 demo rows and 0 non-demo staff rows.

## Owner steps, in order, after approval

1. Merge this pull request only when review is done. Do not deploy from the pull-request branch.
2. On a clean `main` checkout that matches `origin/main`, run the existing Cloudflare production upload (`npm run cloudflare:deploy:production`). That command refuses any other branch. Workers Builds failed on this branch before an app build log or a version id existed. The same check on `main` recorded a version id. The upload script allows only a clean `main`. Leave traffic on the current version until the new version is checked.
3. Run `scripts/sql/disable-demo-accounts.sql` in the DigiWhiteBoard database. It sets `status = disabled` on the nine listed `@demo.com` emails only. It does not change hashes and cannot match another staff email.
4. Do not rotate `ADMIN_SESSION_SECRET` as part of that disable. Existing staff cookies stay valid until they expire (12 hours) or the employee signs out. Demo cookies stop being accepted as soon as this code is serving traffic, because production ignores the demo flag. Employees do not have to sign in again for this release.
5. Rotate `ADMIN_SESSION_SECRET` only in a later, separate approval. Replacing that secret invalidates every staff and demo cookie at once. Every employee must sign in again. Do that by setting a new secret on the worker, then uploading a version that uses it. Do not put the new value in git.

## Workers Builds failure

The GitHub check `Workers Builds: digiwhiteboard` on this branch completed in the same second it started, with no build log and no version id. On `main` the same check succeeded and recorded a version id, also in a single second. That is the deploy/version record, not an OpenNext compile. `npm run cloudflare:deploy:production` calls `scripts/check-cloudflare-production-source.mjs`, which throws unless the checkout is a clean `main` matching `origin/main`. This branch cannot pass that upload. GitHub Actions typecheck, tests, and build succeeded.

## Sentry

`npm run test:sentry-scrub` uses synthetic contact, care-note, payment, token, and Gingr payload strings and asserts they are replaced before an event is sent. Sample rates and the Sentry project settings are unchanged.
