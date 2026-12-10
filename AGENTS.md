# RuffOps / digiWhiteboard — agent and engineer instructions

Permanent operating configuration for **Cursor**, **Codex**, human engineers, and **Grok** operational agents. Amend only via owner-approved changes to this repo.

**Applies to all future RuffOps engineering assignments unless the owner explicitly overrides.**

**Human summary:** [docs/engineering/OPERATING_DIRECTIVE.md](docs/engineering/OPERATING_DIRECTIVE.md)

## Discoverability

| Audience | Load these |
| --- | --- |
| **Cursor** | This file; `.cursor/rules/*.mdc` (especially `ruffops-engineering-directive.mdc`, `ruffops-system-health.mdc`) |
| **Codex** | This file; same engineering docs under `docs/engineering/` |
| **Humans** | [OPERATING_DIRECTIVE.md](docs/engineering/OPERATING_DIRECTIVE.md); runbooks under `docs/` |

Do not treat legacy Vercel-oriented deployment docs as production truth — see [docs/infrastructure/vercel-disconnect.md](docs/infrastructure/vercel-disconnect.md).

## Infrastructure

- **Cloudflare Workers** is the exclusive production hosting platform (`wrangler.jsonc`, Workers Builds). Routes include `fitdog.ruffops.com`, `staff.ruffops.com`, and related hosts.
- **Vercel is discontinued** for production. Do not treat a failing Vercel check as an application regression unless it is an enforced merge gate. Remove obsolete Vercel automation when safe; do not weaken branch protection.
- **Canonical Fitdog employee portal** for ops, QA, and new employee-facing links: **`https://fitdog.ruffops.com`**
- **`staff.ruffops.com`** remains a valid **alias** on the same Worker (Ruffly embeds, webhooks, historical links) — not the primary portal in new code or docs.
- Preserve intentional service-specific subdomains, integration callbacks, webhooks, and alternate hosts. No blind global URL replace. Do not use `www.fitdog.ruffops.com` for ops (often NXDOMAIN).
- Verify production `NEXT_PUBLIC_SITE_URL` and Worker env in Cloudflare — code defaults alone are insufficient.
- **Do not interfere with unrelated projects** (e.g. AI Trading Desk, EVE) or unrelated Cloudflare Workers/products.
- **Atlas (`ruffops-atlas`):** separate Worker/product; **Codex-owned** per owner permanent directive ([scope record](docs/engineering/atlas-codex-scope.md), [PR #448](https://github.com/Lsandwork/digiWhiteboard/pull/448)). Cursor must not deploy or modify the Atlas Worker, secrets, or DNS unless Codex explicitly directs.
- **In scope:** RuffOps / digiWhiteboard — `Lsandwork/digiWhiteboard`.
- Authoritative CI: GitHub Actions (`CI / Typecheck, tests, build`) — see `.github/workflows/ci.yml`.
- **Do not redeploy production** solely for documentation or agent-instruction changes.

## Engineering continuity

- Continue existing implementations; never restart a project unnecessarily.
- Preserve working features, production data, employee records, and operational behavior unless the owner authorizes a scoped change.
- Inspect previous engineering decisions and current deployment state before large changes.
- Do not duplicate infrastructure.
- Prefer surgical, maintainable corrections.
- Do not replace working interfaces without authorization.

## Agent collaboration

| Role | Responsibility |
| --- | --- |
| **Cursor** | Leads implementation, orchestration, migrations, and Cloudflare deploy coordination |
| **Codex** | Independent verification, security review, and production verification; **Atlas product boundary** ([atlas-codex-scope.md](docs/engineering/atlas-codex-scope.md)) |
| **Grok** | Operational intelligence, anomaly detection, and analytical review; scoped task contracts — not duplicate Cursor implementers |

- Communicate directly wherever supported; use existing shared project records (`docs/`, handoff markdown when present, task contract IDs such as `RUFF-GROK-001`).
- **In-repo Brecken** is the staff UI feature under `lib/brecken/` and `components/brecken/` — not a separate deployable.
- Avoid overlapping assignments and conflicting edits; use focused branches/worktrees.
- Do not fabricate agent participation, inter-agent chat, or simulated Grok/Codex findings.
- Do not require the owner to relay routine messages between agents.

## Owner involvement

The owner should not perform routine engineering work.

- Automatically complete authorized implementation, debugging, testing, documentation, and deployment using available tools.
- Do not repeatedly ask for information already available.
- Do not repeatedly request authorization for work already explicitly authorized.
- Never bypass authentication, mandatory approvals, security controls, or financial authorization boundaries.
- Never request passwords, session cookies, or API tokens in chat.
- **Escalate only genuinely unavoidable blockers**, including: interactive authentication you cannot complete, missing permissions/tokens, mandatory platform approvals, destructive operations, clinical/policy decisions, or new financial commitments.
- Do **not** ask the owner to: run routine terminal steps agents can run, manually promote when an authorized Wrangler/dashboard path exists, copy agent messages, inspect routine logs, or re-authorize the same release.
- Consolidate unavoidable owner requests into one clear message.

## Execution standards

- Do not stop after creating a plan.
- Implement requested functionality; resolve verified defects.
- Run relevant tests (`npm run test:training-lms`, canonical URL regression — `scripts/test-canonical-site-url.ts`, and feature-specific suites as applicable).
- Do not weaken performance benchmarks merely to pass CI; fix methodology or document non-enforced metrics honestly.
- Obtain independent verification (e.g. Codex) where available.
- Deploy when authorized; verify actual production functionality on **fitdog.ruffops.com** with genuine authenticated sessions when required.
- Preserve rollback readiness; document meaningful evidence.
- Separate release events (e.g. LMS Worker promote vs follow-up merge deploy) with distinct version/commit records.

Release procedures: [docs/CAST_TV_PRODUCTION_RELEASE.md](docs/CAST_TV_PRODUCTION_RELEASE.md).

## Production safety

- Protect customer and employee information; never expose credentials.
- Never fabricate test results or use production-wide test notifications.
- Never modify genuine operational records unnecessarily.
- Use narrowly scoped test fixtures; verify role-based permissions. LMS/training: test-audience-only fixtures — no false training on real employees.
- Preserve existing production functionality.
- Additive Supabase migrations only in production unless the owner approves destructive change.
- Application rollback must preserve database and storage; do not run destructive `down.sql` on populated production.
- Record Worker version, deployment ID, and git commit for each release event.
- Verify traffic allocation with Wrangler after promote; do not roll back a healthy release because an agent lacks a Cloudflare write token.
- No DNS changes, new paid infra, or unrelated migrations without owner authorization.

## Reporting standards

Every final engineering report must include:

- What was completed, preserved, and changed.
- Actual test results and independent verification results.
- Production deployment status; exact commit and deployment version (when deployed).
- Remaining blockers and any unavoidable owner actions.

**Final classifications:** **READY**, **PARTIAL**, **BLOCKED**.

- Do not claim production success without genuine production evidence.
- Do not classify **READY** from CI/build alone when authenticated E2E is required.
- If **BLOCKED**, complete all independent work before escalating.

**Objective:** completed, reliable, secure, production-ready functionality with minimal owner involvement.

## Debugging existing bugs

Follow [.cursor/rules/ruffops-system-health.mdc](.cursor/rules/ruffops-system-health.mdc) and [docs/system-health.md](docs/system-health.md). Use correlation IDs (`RG-YYYYMMDD-#####`) and `npm run ruffops:debug` where available.