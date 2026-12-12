# Workers Preview — admin authentication bindings

Production `fitdog.ruffops.com` uses Cloudflare Worker **variables and secrets** on the `digiwhiteboard` Worker.

**Workers Previews do not inherit production secrets or variables.** Each branch Preview only receives `wrangler.jsonc` → `previews.vars` plus secrets you attach to that Preview (or Preview base config).

Runtime inventory (booleans only): `GET /api/admin/login/readiness` on the Preview hostname.

## PR #454 branch Preview (My Shift V2 — current)

| Field | Value |
| --- | --- |
| Preview name | `cursor-my-shift-v2-05d4` |
| Intended git commit | Head of `cursor/my-shift-v2-05d4` (see [PR #454](https://github.com/Lsandwork/digiWhiteboard/pull/454) Cloudflare bot comment) |
| Example deployment host | `https://f938fdb1-digiwhiteboard.lsand-work.workers.dev` (`e657b938`; rotates per Workers Builds deploy — use PR #454 Cloudflare comment) |
| Dashboard deep link | [digiwhiteboard → this Preview](https://dash.cloudflare.com/?to=/92fb0913f0524559152da6b3817bfd5f/workers/services/view/digiwhiteboard/production/previews/cursor-my-shift-v2-05d4) |

Attach the four auth secret **names** to **this** branch Preview (not only #453). After adding secrets, **push any commit** on the PR branch (or redeploy from dashboard) so the uploaded Worker version binds them — dashboard secrets alone do not update an already-deployed preview host until the next version upload.

Until `probe-admin-login-readiness.mjs` exits **0**, do not run CDP My Shift acceptance on the preview host.

After `GINGR_API_KEY` is attached, push any commit on the PR branch so Workers Builds uploads a Worker version that binds the secret (dashboard-only secret edits do not retarget an already-live preview hostname).

## PR #453 branch Preview (Team Engagement LMS)

| Field | Value |
| --- | --- |
| Preview name | `cursor-team-engagement-lms-transform-0c8d` |
| Intended git commit | Head of `cursor/team-engagement-lms-transform-0c8d` (see Cloudflare PR table) |
| Dashboard deep link | [digiwhiteboard → this Preview](https://dash.cloudflare.com/?to=/92fb0913f0524559152da6b3817bfd5f/workers/services/view/digiwhiteboard/production/previews/cursor-team-engagement-lms-transform-0c8d) |

The `*.workers.dev` hostname **changes per deployment**; always use the Preview link on the active PR (Cloudflare bot comment).

## Required bindings (names only)

| Name | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (if missing on a Preview **version**, server auth can derive the URL from the `ref` claim in `SUPABASE_SERVICE_ROLE_KEY`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin login lookup + LMS server routes |
| `ADMIN_SESSION_SECRET` | Sign `fitdog_admin_session` cookie |
| `GINGR_API_KEY` | Live Gingr floor sync for My Shift care panels (allergies, feeding notes, on-site counts) |

Optional: `ADMIN_PASSWORD_HASH` or `ADMIN_PASSWORD` (Super Admin env alias only).

`CRON_SECRET` is required on the Worker per `wrangler.jsonc` but does **not** block admin login.

## Security posture — where to attach secrets

### Prefer **branch Preview** over global Preview base (recommended for #453)

Use **branch-scoped** secrets so untrusted PR Previews never receive production credentials:

```bash
npx wrangler preview secret put ADMIN_SESSION_SECRET --name cursor-team-engagement-lms-transform-0c8d
# repeat per binding name, or:
npx wrangler preview secret bulk .env.preview-secrets --name cursor-team-engagement-lms-transform-0c8d
```

Avoid `preview base-config secret bulk` unless you intentionally want **all** future PR Previews to inherit the same auth stack.

### Supabase: isolated staging vs production project (LMS acceptance tradeoff)

| Approach | Auth | LMS acceptance (#453) |
| --- | --- | --- |
| **A — Production Supabase** on **this branch Preview only** | Real employee accounts; same data as fitdog | **Full** — real `training_lms_*` modules, KPIs, storage signed URLs, completions CSV |
| **B — Isolated Supabase project** | Safer; no prod `service_role` on `workers.dev` | **Partial unless seeded** — empty DB has no modules/videos; you must run migrations + narrow fixtures before playback/metrics tests |

There is **no** separate staging Supabase documented in-repo for Preview today. For owner-critical LMS acceptance on Preview, **Option A on the single branch Preview** is the practical path; mitigate exposure by branch-only secrets (not global base), optional [Cloudflare Access](https://developers.cloudflare.com/workers/previews/custom-domains/) on Preview hostnames, and rotating review credentials after merge.

Do **not** weaken production auth or copy prod cookies into the browser.

## Dashboard setup (exact click path; paste values only in UI)

1. Open [Cloudflare dashboard](https://dash.cloudflare.com/) → account **lsand-work** (ID `92fb0913f0524559152da6b3817bfd5f`).
2. **Workers & Pages** → **digiwhiteboard**.
3. **Previews** (under production service) → select **`cursor-team-engagement-lms-transform-0c8d`**  
   Direct link: [Preview settings](https://dash.cloudflare.com/?to=/92fb0913f0524559152da6b3817bfd5f/workers/services/view/digiwhiteboard/production/previews/cursor-team-engagement-lms-transform-0c8d).
4. **Settings** → **Variables and Secrets** (or **Secrets** tab on the Preview deployment).
5. For each name in the table above: **Add** → **Secret** → name exactly as listed → paste value from your existing production Worker secret store (dashboard **Production** → **Settings** → **Variables and Secrets** shows names only on the left; use **Edit** there to copy values on a trusted machine — never into chat).
6. **Save** / deploy. Adding secrets creates a new Worker **version**; if `GET /api/admin/login/readiness` still shows `bindings.*: false`, push any commit on the PR branch (or redeploy from the dashboard) so Workers Builds uploads a version that includes the updated bindings.
7. Workers Builds may need a minute; the Preview URL in the PR comment should reflect the latest commit.

Copy production values on a trusted machine; never commit `.env` files with secrets.

## Wrangler CLI (trusted machine + API token)

List secret **names** already on this branch Preview:

```bash
npx wrangler preview secret list --name cursor-team-engagement-lms-transform-0c8d
```

Branch-only bulk upload (gitignored local file):

```bash
npx wrangler preview secret bulk .env.preview-secrets --name cursor-team-engagement-lms-transform-0c8d
```

## Pre-flight gate (no owner password)

Point probes at the **current** Preview host from the PR comment:

```bash
export TRAINING_LMS_ACCEPTANCE_BASE_URL="https://<deployment-id>-digiwhiteboard.lsand-work.workers.dev"
node scripts/probe-admin-login-readiness.mjs   # exit 0 required
```

| Check | Pass |
| --- | --- |
| `GET /admin/login` | 200 |
| `GET /api/admin/login/readiness` | `"loginReady": true`, all `bindings.*` true |
| `POST /api/admin/login` bogus creds | **401**, not 503 |
| `GET /api/admin/training-lms?view=manage` (no cookie) | **401** |

Only after all pass: owner sign-in on Preview for CDP / §25 / §26 acceptance.

## References

- [Workers Previews — configuration](https://developers.cloudflare.com/workers/previews/configuration/)
- [Wrangler `preview secret`](https://developers.cloudflare.com/workers/wrangler/commands/#preview-secret-put)
- Repo: `wrangler.jsonc` `previews` block (`ENVIRONMENT=preview`)