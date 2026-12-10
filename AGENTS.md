# RuffOps / digiWhiteboard — agent and engineer instructions

Permanent operating configuration for **Cursor**, **Codex**, human engineers, and scoped **Grok** task bots. Amend only via owner-approved changes to this repo.

**Human summary:** [docs/engineering/OPERATING_DIRECTIVE.md](docs/engineering/OPERATING_DIRECTIVE.md)

## Discoverability

| Audience | Load these |
| --- | --- |
| **Cursor** | This file; `.cursor/rules/*.mdc` (especially `ruffops-engineering-directive.mdc`, `ruffops-system-health.mdc`) |
| **Codex** | This file; same engineering docs under `docs/engineering/` |
| **Humans** | [OPERATING_DIRECTIVE.md](docs/engineering/OPERATING_DIRECTIVE.md); runbooks under `docs/` |

Do not treat legacy Vercel-oriented deployment docs as production truth — see [docs/infrastructure/vercel-disconnect.md](docs/infrastructure/vercel-disconnect.md).

## Project boundaries

- **In scope:** RuffOps / digiWhiteboard — `Lsandwork/digiWhiteboard`
- **Out of scope:** AI Trading Desk, EVE, unrelated Cloudflare Workers or products
- **Atlas (`ruffops-atlas`):** Codex-owned production. Cursor must not deploy, modify the Atlas Worker, secrets, or DNS unless Codex explicitly directs.
- Preserve production data, employee records, and operational features unless the owner authorizes a scoped change.

## Production hosting

- **Cloudflare Workers** is the exclusive production host (`fitdog.ruffops.com`, `staff.ruffops.com`, related routes). Config: `wrangler.jsonc`, Workers Builds.
- **Vercel is discontinued** for production. Do not treat a failing Vercel check as an application regression unless it is an enforced merge gate. Remove obsolete Vercel automation when safe; do not weaken branch protection.
- **Do not redeploy production** solely for documentation or agent-instruction changes.

Authoritative CI: GitHub Actions (`CI / Typecheck, tests, build`) — see `.github/workflows/ci.yml`.

## Canonical URLs

- **Primary staff portal** for ops, QA, and new employee-facing links: **`https://fitdog.ruffops.com`**
- **`staff.ruffops.com`** remains a valid **alias** on the same Worker (Ruffly embeds, webhooks, historical links) — not the primary portal in new code or docs.
- Do not use `www.fitdog.ruffops.com` for ops (often NXDOMAIN).
- Verify production `NEXT_PUBLIC_SITE_URL` and Worker env in Cloudflare; code defaults alone are insufficient.
- No blind global URL replace; preserve integration callbacks, webhooks, and intentional alternate hosts.

## Production safety

- Additive Supabase migrations only in production unless the owner approves destructive change.
- Application rollback must preserve database and storage; do not run destructive `down.sql` on populated production.
- Record Worker version, deployment ID, and git commit for each release event.
- Verify traffic allocation with Wrangler after promote; do not roll back a healthy release because an agent lacks a Cloudflare write token.
- No DNS changes, new paid infra, or unrelated migrations without owner authorization.

Release procedures and traffic commands: [docs/CAST_TV_PRODUCTION_RELEASE.md](docs/CAST_TV_PRODUCTION_RELEASE.md) (pattern applies to Worker releases generally).

## Release and CI

- Run `npm run test:training-lms` and canonical URL regression tests where applicable (`scripts/test-canonical-site-url.ts`).
- Do not weaken performance benchmarks merely to pass CI; fix methodology or document non-enforced metrics honestly.
- Separate release events (e.g. LMS Worker promote vs follow-up merge deploy) with distinct version/commit records.

## Agent roles and collaboration

| Role | Responsibility |
| --- | --- |
| **Cursor** | Implementation, orchestration, migrations, Cloudflare deploy coordination, evidence-backed acceptance |
| **Codex** | Independent engineering, security, and production verification; Atlas authority |
| **Grok bots** (Ruff, Brecken, Oakley, etc.) | Scoped analysis, UI, security review per task contracts — not duplicate Cursor implementers |

- **In-repo Brecken** is the staff UI feature under `lib/brecken/` and `components/brecken/` — not a separate deployable; Grok coordination for external bots uses task contracts (e.g. `RUFF-GROK-001`) and handoff records when the owner provides them (often in project store / `docs/`, not necessarily in git).
- Reuse shared records: `docs/`, handoff markdown when present, task contract IDs.
- Do not fabricate inter-agent chat or simulate Grok/Codex findings.
- Avoid concurrent conflicting changes; use focused branches/worktrees.
- Do not require the owner to relay routine messages between agents.

## Owner escalation (minimize)

Interrupt the owner only for: unavoidable interactive authentication, missing permissions/tokens, mandatory platform approvals, destructive operations, clinical/policy decisions, or new financial commitments.

Do **not** ask the owner to: run routine terminal steps agents can run, manually promote when an authorized Wrangler/dashboard path exists, copy agent messages, inspect routine logs, or re-authorize the same release.

Never request passwords, session cookies, or API tokens in chat.

## Acceptance standards

- Production acceptance on **fitdog.ruffops.com** with genuine authenticated sessions.
- Unit tests do not substitute for authenticated end-to-end acceptance when the owner requires E2E.
- Do not classify **READY** from CI/build alone.
- Use test-audience-only fixtures for LMS; no false training on real employees.

## Debugging existing bugs

Follow [.cursor/rules/ruffops-system-health.mdc](.cursor/rules/ruffops-system-health.mdc) and [docs/system-health.md](docs/system-health.md). Use correlation IDs (`RG-YYYYMMDD-#####`) and `npm run ruffops:debug` where available.