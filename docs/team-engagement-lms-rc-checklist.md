# PR #453 — RC checklist (merged 2025-12-11; promote per §22)

Branch: `cursor/team-engagement-lms-transform-0c8d`  
Production pin (preserve): deployment `40baa015` / git `767461d` / Worker `2ff5f49c` @ 100%

## Pre-merge (engineering)

- [x] Authoritative CI green on `8f340e08` / merge `0524f330` (GitHub Actions + Workers Builds; ignore Vercel)
- [ ] `origin/main` merged or rebased; no unresolved conflicts
- [ ] `npm run test:training-lms` + `npm run test:team-engagement` + `npm run test:admin-login-readiness`
- [ ] Preview auth gate: `TRAINING_LMS_ACCEPTANCE_BASE_URL=<PR preview> node scripts/probe-admin-login-readiness.mjs` → exit **0**
- [ ] Live acceptance on **Preview only** (CDP §25, §26 full viewport) — not legacy prod UI
- [ ] §28 matrix **READY** rows have evidence under Project store `media/team-engagement/`

## Preview auth (operator — branch `cursor-team-engagement-lms-transform-0c8d` only)

See `docs/infrastructure/workers-preview-auth.md`. Branch Preview secrets configured (owner 2025-12-11); after secret changes, push a commit so Workers Builds binds secrets on the uploaded version. Probe PASS on `492ef998` / `b442dc25-digiwhiteboard.lsand-work.workers.dev`.

## Deploy / promote (owner-authorized only)

- [ ] Promote Worker **v79** `8c150fa2-c839-4daf-99b1-3ba1e4aa72d3` (tag `0524f330…`) from merged `main` build
- [ ] Record promoted deployment ID + git SHA
- [ ] Rollback target: `40baa015` / `767461d` / `2ff5f49c`
- [ ] Smoke: Super Admin → Team Engagement → Training LMS (new workspace + management playback)
- [ ] No destructive DB migrations; additive only

## Rollback

1. Cloudflare → `digiwhiteboard` → active deployment → roll back to version tagged `767461d` (deployment `40baa015`).
2. Verify `fitdog.ruffops.com` Training LMS returns to pinned behavior if rollback triggered.
3. Application rollback does not run destructive `down.sql` on populated production.