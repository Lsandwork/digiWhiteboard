# RuffOps engineering operating directive

Owner-authorized permanent configuration for digiWhiteboard. Synthesized from RuffOps directives (Dec 2025–Dec 2026). Change only through reviewed repo updates.

## Where instructions live

| Document | Purpose |
| --- | --- |
| [**AGENTS.md**](../../AGENTS.md) | Shared entrypoint for Cursor, Codex, and automation |
| **`.cursor/rules/ruffops-engineering-directive.mdc`** | Always-on Cursor boundaries |
| **`.cursor/rules/ruffops-system-health.mdc`** | Cursor debugging playbook |
| [**docs/system-health.md**](../system-health.md) | Observability, CLI, correlation IDs |
| [**docs/infrastructure/vercel-disconnect.md**](../infrastructure/vercel-disconnect.md) | Vercel removed from production path |
| [**docs/CAST_TV_PRODUCTION_RELEASE.md**](../CAST_TV_PRODUCTION_RELEASE.md) | Cloudflare Worker release and traffic gates |

Older runbooks under `docs/route-generator/` and `docs/ruffly-*` may still mention Vercel; treat Workers + [vercel-disconnect](../infrastructure/vercel-disconnect.md) as authoritative for hosting.

## Project boundaries

- Repository: `Lsandwork/digiWhiteboard`
- **Out of scope:** AI Trading Desk, EVE, unrelated Cloudflare projects
- **Atlas:** separate Codex-owned Worker (`ruffops-atlas`) — Cursor does not own it

## Production

- **Host:** Cloudflare Workers (`wrangler.jsonc`, Workers Builds)
- **Staff portal (canonical):** https://fitdog.ruffops.com
- **Alias:** https://staff.ruffops.com (same Worker; keep for integrations)
- **CI gate:** GitHub Actions — typecheck, tests, build (including Brecken and training-LMS suites where configured)

## Safety and releases

- Prefer additive Supabase migrations in production
- Record git commit, Worker version, and deployment ID per release
- Promote/rollback via documented Wrangler traffic commands; reconcile deployment IDs on mismatch
- Documentation changes do not require a production deploy

## People and agents

| Actor | Role |
| --- | --- |
| Owner | Approvals for destructive change, spend, and policy |
| Cursor | Day-to-day implementation and release coordination |
| Codex | Independent verification; Atlas authority |
| Grok task bots | Contract-scoped work — coordinates via shared docs/handoffs, not duplicate implementation |

Minimize owner interruptions: agents run routine commands, use authorized deploy paths, and avoid relay requests.

## Acceptance

Validate on **fitdog.ruffops.com** with real authenticated sessions when shipping user-facing behavior. LMS and training flows use test-audience fixtures only.

For the complete machine-oriented checklist, see [**AGENTS.md**](../../AGENTS.md).