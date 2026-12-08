# CAST-TV production release

The canonical release source is `origin/main`. Use a clean local `main` checked out at the same commit. The manual production command verifies the commit. The Wrangler build hook runs the CAST-TV upload and delivery regressions before building the OpenNext artifact.

In Cloudflare Workers Builds, set the production branch to `main`. Leave Build command empty so Wrangler's build hook runs once. Set the Production Deploy command to `CLOUDFLARE_BUILD=1 npx wrangler versions upload --minify --keep-vars --no-upload-source-maps --tag "$WORKERS_CI_COMMIT_SHA"`. Set the Previews Base command to `npx wrangler preview`. The `previews` configuration defines the isolated branch environment with scheduled jobs and browser automation disabled. A successful production build stages a commit-tagged version for review. Production traffic moves only when an operator explicitly deploys a validated version.

Run `npm run cloudflare:deploy:production` with the existing production build environment. Wrangler uploads an inactive minified version of `digiwhiteboard` and preserves dashboard variables. Source-map upload is disabled because the generated maps exceed the Workers upload limit. Record the Git commit, the previous active Worker version, and the new Worker version.

Worker builds can compile the browser Supabase values when supplied. Otherwise, Staff, Lobby, and walk boards obtain the public Supabase URL and anon or publishable key from the existing runtime bindings at `/api/board/realtime-config`. The endpoint validates the project URL and key role. Verify browser real-time events on the candidate in addition to the HTTP route.

Compare runtime variable and secret binding names, service bindings, and the Worker configuration with the active version before moving traffic. Have the designated release operator attach the candidate at zero normal traffic with `npm run cloudflare:traffic:production -- attach <expected-deployment-id> <candidate>`. The command checks that the candidate tag matches the verified canonical commit. For targeted requests, send `Cloudflare-Workers-Version-Overrides: digiwhiteboard="<candidate>"` and verify the response came from the candidate. Record the resulting deployment ID and the evidence for CAST-TV, Staff, Lobby, and the authenticated Marketing Dashboard.

Promote through `npm run cloudflare:traffic:production -- promote <expected-deployment-id> <candidate>`. The command validates the local commit against `origin/main`, checks the recorded deployment ID, and verifies that the candidate is still at 0%. It emits the observed deployment ID and traffic after promotion. Repeat authenticated production smoke checks. For a confirmed regression, use `npm run cloudflare:traffic:production -- rollback <expected-deployment-id> <prior-verified-version>`, then verify the restored deployment and the affected workflow.

The traffic command acquires one host-local lock across worktrees and sessions. Coordinate through one designated operator across machines and the Cloudflare dashboard. An unexpected deployment ID stops the command for reconciliation. If an interrupted process leaves a lock, check `owner.json`, verify that the release process has stopped, and reconcile Cloudflare deployment history before clearing the lock.

## Floor Ops release completion — PR #443

**Status: complete.** On 2026-12-07 at 6:54 PM Pacific (2026-12-08 02:54 UTC), the owner-authorized, one-time full-traffic acceptance exception was used after the randomized canary could not attribute authenticated browser requests reliably. The exception and rollback condition were recorded in the Cloudflare deployment message. This applies only to this release and does not change the standard release gate for future deployments.

- Source: `Lsandwork/digiWhiteboard`, merged PR #443, commit `ddb13572884bd530ce128741bcd863bb0be44e4f`.
- Cloudflare Worker `digiwhiteboard` deployment: `9f39c1f4-67c3-4319-9d05-32b508d8492e`.
- Active version and allocation: `a390a6fc-f4de-464b-95f9-47e5ae6127d5` at 100% production traffic, confirmed by `wrangler deployments status`.
- Retained rollback version: `3568dd3f-ff5f-427b-81d1-d06672b3b9e6`.
- Existing CI and relevant role-access regression checks passed before activation.

Authenticated production acceptance used the signed-in Super Admin session. The Floor Ops hub showed the cleaned navigation without Package Group Walks, RuffOps Checklist, Checklist, Shift Handoffs, Yard Commands, Trainer Ops, Write Ups, or the Floor Ops Notifications entry; the global notifications control remained visible. Team Reminders loaded with its current checks. Team Log loaded existing open and archived records; no records were changed. The legacy Package Group Walks route displayed “Package Group Walks is no longer available.” The Management Support Write Ups form loaded; no form was submitted. A Floor Ops screenshot was captured during verification.

Cloudflare metrics showed candidate invocations, zero Worker errors, and zero candidate asset 4xx/5xx responses. The Cloudflare Metrics page’s active-deployment card still displayed the earlier baseline after refresh; the deployment status API independently confirmed the candidate at 100%, and authenticated pages displayed the candidate UI.

Acceptance limitations: an ordinary non-admin staff session was not independently exercised live; role-access regression checks had passed in CI. The Metrics deployment card was stale as described above. Browser console telemetry and unrelated operational workflows were not independently exercised during this acceptance. The production deployment and rollback version remain in place.

## One-time Team Reminders tile release exception

For the Team Reminders tile enhancement only, the owner authorized a full-traffic maintenance release in place of randomized zero-traffic acceptance because authenticated request attribution was unavailable. The owner acknowledged that production staff would receive the candidate during acceptance. This exception is limited to the tile enhancement and expires when this release is accepted or rolled back; it does not change the standard gate for future releases.

Before activation, confirm the candidate is built from the merged source, required checks pass, the previous verified Worker version is available for immediate rollback, the signed-in staff session and Cloudflare error metrics are ready, and Worker bindings, migrations, and scheduled execution do not change. Verify the Floor Ops tile and existing Team Reminders page in the authenticated staff UI within five minutes. Roll back immediately to the previous verified version if acceptance fails, a critical regression appears, or acceptance remains inconclusive at five minutes. Do not change reminder records, database schemas, scheduler settings, or secrets as part of this exception.
