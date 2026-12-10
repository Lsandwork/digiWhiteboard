# RuffOps engineering operating directive

Owner-authorized permanent configuration for digiWhiteboard. **Applies to all future engineering assignments unless the owner explicitly overrides.** Change only through reviewed repo updates.

## Where instructions live

| Document | Purpose |
| --- | --- |
| [**AGENTS.md**](../../AGENTS.md) | Shared entrypoint for Cursor, Codex, and automation |
| **`.cursor/rules/ruffops-engineering-directive.mdc`** | Always-on Cursor boundaries |
| **`.cursor/rules/ruffops-system-health.mdc`** | Cursor debugging playbook |
| [**docs/system-health.md**](../system-health.md) | Observability, CLI, correlation IDs |
| [**docs/infrastructure/vercel-disconnect.md**](../infrastructure/vercel-disconnect.md) | Vercel removed from production path |
| [**docs/CAST_TV_PRODUCTION_RELEASE.md**](../CAST_TV_PRODUCTION_RELEASE.md) | Cloudflare Worker release and traffic gates |
| [**docs/engineering/atlas-codex-scope.md**](./atlas-codex-scope.md) | Owner-recorded Atlas vs digiWhiteboard scope (Codex) |

Older runbooks under `docs/route-generator/` and `docs/ruffly-*` may still mention Vercel; treat Workers + [vercel-disconnect](../infrastructure/vercel-disconnect.md) as authoritative for hosting.

## Infrastructure

- **Production host:** Cloudflare Workers only (`wrangler.jsonc`, Workers Builds).
- **Vercel:** discontinued for production (see [vercel-disconnect](../infrastructure/vercel-disconnect.md)); optional failing Vercel checks are not authoritative regressions unless enforced as merge gates.
- **Canonical employee portal:** https://fitdog.ruffops.com
- **Alias:** https://staff.ruffops.com (same Worker; Ruffly, webhooks, legacy links).
- Preserve intentional subdomains and integrations; no blind global URL rewrites.
- **Out of scope:** AI Trading Desk, EVE, unrelated Cloudflare projects.
- **Atlas (`ruffops-atlas`):** separate product; Codex-owned boundary per [atlas-codex-scope.md](./atlas-codex-scope.md) (owner directive via PR #448) — Cursor does not deploy or change it without Codex direction.
- Repository: `Lsandwork/digiWhiteboard`.
- **CI gate:** GitHub Actions — typecheck, tests, build (Brecken, training-LMS, and related suites where configured).
- Documentation-only changes do not require a production deploy.

## Engineering continuity

Continue in-flight work; preserve production data and working features. Inspect prior decisions and live deployment state. Prefer surgical fixes; do not restart projects or replace working UIs without authorization. Avoid duplicating infrastructure.

## Agent collaboration

| Actor | Role |
| --- | --- |
| **Cursor** | Implementation, migrations, release coordination |
| **Codex** | Independent verification and security review; Atlas authority |
| **Grok** | Operational intelligence, anomaly detection, analytical review per task contracts |

Use shared records in `docs/` and handoffs when present. Communicate directly between agents where supported. Avoid overlapping or conflicting edits. Do not fabricate participation. In-repo **Brecken** (`lib/brecken/`) is staff UI, not a separate deployable.

## Owner involvement

The owner should not do routine engineering. Agents run implementation, tests, docs, and authorized deploys. Do not relay messages between agents, re-ask for known facts, or re-request authorization already given. Never bypass auth, approvals, security controls, or spend limits. Escalate only unavoidable blockers; consolidate asks into one clear message. Never request secrets in chat.

## Execution standards

Ship working code, not plans only. Fix verified defects. Run relevant tests; use Codex or other independent verification when available. Deploy when authorized and verify on **fitdog.ruffops.com** with real sessions when user-facing. Keep rollback paths; record commit and Worker version/deployment ID per release. See [CAST_TV_PRODUCTION_RELEASE.md](../CAST_TV_PRODUCTION_RELEASE.md) for traffic promotion patterns.

Production DB: prefer additive Supabase migrations; roll back apps without destructive `down.sql` on populated data.

## Production safety

Protect PII; no credential exposure. No fabricated tests or production-wide test notifications. Do not touch real operational records without cause. Narrow test fixtures; check role permissions. LMS uses test audiences only.

## Reporting standards

Final reports must state what changed vs was preserved, real test and verification outcomes, deployment status (commit + version when applicable), and remaining blockers or owner actions.

Classify outcomes as **READY**, **PARTIAL**, or **BLOCKED**. No production success claims without evidence; CI alone is insufficient when E2E is required. If blocked, finish all independent work before escalating.

**Goal:** reliable, secure, production-ready functionality with minimal owner time.

Full checklist: [**AGENTS.md**](../../AGENTS.md).