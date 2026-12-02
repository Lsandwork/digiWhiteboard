# RuffOps Intelligence coordination

Shared record for work on `Lsandwork/digiWhiteboard` branch `feature/ruffops-intelligence`. This document describes what was on the remote when this reconciliation was written. It does not claim that another agent edited a file unless that edit is in a commit this worker inspected.

## Assigned ownership

| Area | Owner | What that means here |
| --- | --- | --- |
| Intelligence / reasoning | Grok (xAI provider already in this branch) | `lib/intelligence/xai-provider.ts` and agent instructions stay the Grok path. Brecken remains Gemini. This reconciliation did not replace either provider. |
| App, UX, and feature contracts | Cursor | This worker (`bc-88d9c278-a1ca-5d32-ab0d-365262056d3e`) reconciled committed caller contracts: one orchestrator entry for Ask Grok, conversation writes only through persistence, and the command-center freshness label for the compact ops projection. |
| Review, security, regression, Cloudflare, release validation | Codex | Not performed as a separate review pass in this change. This worker ran the checks listed under completion evidence and did not deploy. |
| DB/cache ops projection | Worker `bc-291aa236-aebe-4be7-9539-9fcc025ad2a4` | Described as still implementing the projection. This worker did not message it and did not edit the files in its committed gateway change. |

## What was on the remote

Fetched `origin/feature/ruffops-intelligence` at `74d0de9e02a05eea12c2efc1504d7f65de78b9f6` (2026-12-02 11:20 AM Pacific).

Commits on the branch above `main` (`e7c4ff76`):

1. `5c0b1e9f` — `feat(intelligence): add Grok-powered Intelligence Command Center`
2. `74d0de9e` — `fix(intelligence): stop tool gateway from polling Gingr/Samsara`

Open pull request: [#392](https://github.com/Lsandwork/digiWhiteboard/pull/392), base `main`, head `feature/ruffops-intelligence` at `74d0de9e`. No second open pull request targets `feature/ruffops-intelligence`. No other remote branch contains a parallel `lib/intelligence` tree.

`74d0de9e` is on the remote and changes only:

- `lib/intelligence/tools/gateway.ts`
- `lib/intelligence/tools/ops-compact.ts`
- `lib/live-fleet/service.ts`
- `scripts/test-ruffops-intelligence.ts`

This worker could not read that worker's live workspace (cloud-agent lookup returned not accessible). Anything it has edited after `74d0de9e` and not pushed is not on the remote. Those four files were left unchanged.

## Files in play

Canonical, already present, preserved:

- Tool gateway: `lib/intelligence/tools/gateway.ts` (`executeIntelligenceTool`) plus `lib/intelligence/tools/ops-compact.ts` (`loadIntelligenceOpsCompact`) and `lib/intelligence/tools/registry.ts`
- Orchestration: `lib/intelligence/orchestrator.ts` (`enqueueAgentRun`, `processRun`, `dispatchScheduledIntelligence`)
- Persistence: `lib/intelligence/persistence.ts` (runs, findings, usage, and now conversation exchanges)
- Provider: `lib/intelligence/xai-provider.ts`
- Schema (not applied): `supabase/migrations/118_ruffops_intelligence.sql`

Callers updated in this reconciliation:

- `app/api/admin/intelligence/ask/route.ts`
- `lib/intelligence/command-center.ts` (freshness source label only)
- `scripts/test-ruffops-intelligence-orchestration.ts`
- `package.json` (script name only)

Not edited, because they belong to the in-flight projection or to unchanged product surfaces: gateway, ops compact, live fleet service, the original intelligence test, Brecken, staff/lobby whiteboards, CAST-TV, marketing, Gingr, Samsara, Twilio, Resend, auth, and roles.

## Architectural decisions

There is one committed implementation, not two competing apps.

- Agents call `executeIntelligenceTool`. The gateway is allowlisted and read-only. Operations tools use `loadIntelligenceOpsCompact` (DB/cache). Fleet tools call `getLiveFleetSnapshot({ skipSync: true })`. That projection is the one in `74d0de9e` and stays the canonical gateway.
- Scheduled, manual, and Ask Grok runs all go through `processRun`. Ask Grok no longer calls `createXaiResponse` itself and no longer leaves a `queued` conversation run for the cron to synthesize a second time. If the run is already claimed, the route returns `in_progress` and does not make another model call. If Grok returns no synthesis, the route returns a non-ok status and no invented answer.
- Conversation rows are inserted only by `recordConversationExchange`. When migration 118 is absent, that function returns `schemaReady: false` and does not pretend an in-memory chat was stored.
- Command-center freshness for the ops tool is labeled "Operations projection". The Ops Command Center product itself is unchanged. The label no longer implies the intelligence view loaded the live OCC snapshot.
- Cloudflare remains the app host. `wrangler.jsonc` keeps `triggers.crons` empty and `CLOUDFLARE_CRONS_ENABLED` false. `custom-worker.ts` still no-ops `scheduled`. Intelligence dispatch stays on the existing cron list in `vercel.json`, which is the current scheduler file, not a move of the app back to Vercel hosting.
- Brecken stays on Gemini. No simulated ops metrics or placeholder AI success were added.

## Dependencies

- Supabase service role for `intelligence_*` tables (RLS deny-all in migration 118). Tables are not available until that migration is applied outside this change.
- Existing board, body-check report, support, system-health, and fleet cache tables that the gateway already reads.
- `XAI_API_KEY` and `XAI_ENABLED` for real Grok synthesis. Without them the UI stays on configuration-required.
- `CRON_SECRET` for `/api/cron/intelligence-dispatch`.

## Blockers

- Worker `bc-291aa236-aebe-4be7-9539-9fcc025ad2a4` may still be editing the gateway projection locally. Those edits are not on the remote past `74d0de9e`. Do not overwrite `gateway.ts`, `ops-compact.ts`, `lib/live-fleet/service.ts`, or `scripts/test-ruffops-intelligence.ts` until that work is committed.
- Migration `118_ruffops_intelligence.sql` was reviewed and not applied. Production (and this environment) must not receive it until an owner approves a staging apply. Durable runs, findings, and Ask Grok transcripts stay unavailable until then. The code reports `schemaReady: false` instead of faking success.
- No live authenticated E2E against staging data or a real xAI key was run.
- This branch is not ready to merge to `main` and must not be deployed.
- Codex review, security review, and Cloudflare release validation beyond the build/runtime checks below are still open.

## Testing requirements

- `npm run test:ruffops-intelligence`
- `npm run test:ruffops-intelligence-orchestration`
- `npm run typecheck`
- ESLint on the files this reconciliation changed
- `npm run build`
- Cloudflare: confirm `wrangler.jsonc` crons stay empty and `npm run cloudflare:build` completes without re-enabling Worker crons

## Completion evidence

Recorded from this worker's commands on 2026-12-02 (Pacific). Exit code 0 unless noted.

- `npm run test:ruffops-intelligence` — `ruffops intelligence foundation tests passed`
- `npm run test:ruffops-intelligence-orchestration` — `ruffops intelligence orchestration contract tests passed`
- `npx tsc --noEmit --pretty false` — exit 0
- `npx eslint` on the files this reconciliation changed — exit 0
- `npm run lint` (`eslint .`) — aborted twice, JavaScript heap out of memory (exit 134) at the default heap and again with `--max-old-space-size=4096`. Not a rule failure.
- `npx eslint` on `lib/intelligence`, the intelligence API routes, `components/admin/intelligence`, and both intelligence scripts — one pre-existing error in `components/admin/intelligence/IntelligenceCommandCenter.tsx` (`react-hooks/set-state-in-effect` at the existing `load()` effect). That file was not modified here.
- `npm run build` — Next.js 16.4.6 compiled successfully, TypeScript finished, 46 static pages
- `npm run cloudflare:build` — OpenNext Cloudflare 1.20.19 completed and wrote `.open-next/worker.js`. Warnings only: `CRON_SECRET` is not set in this environment (name only; no value printed), and the inner Next build warned that `FitdogBrowserBudget` is not exported from the Next bundle. The Worker entry remains `custom-worker.ts`, which exports that class. `wrangler.jsonc` `triggers.crons` stayed `[]` and `CLOUDFLARE_CRONS_ENABLED` stayed false. Not deployed.

No production migration was applied. No live xAI or authenticated staging run was performed.
