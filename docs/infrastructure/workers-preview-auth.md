# Workers Preview — admin authentication bindings

Production `fitdog.ruffops.com` uses Cloudflare Worker **variables and secrets** configured on the `digiwhiteboard` Worker.

**Workers Previews do not inherit production secrets or variables.** Each branch Preview (for example `cursor-team-engagement-lms-transform-0c8d`) only receives what is defined in `wrangler.jsonc` → `previews.vars` plus Preview-specific secrets configured in the Cloudflare dashboard or via Wrangler.

When Preview auth bindings are missing, `POST /api/admin/login` on the Preview hostname returns **503** with `code: "preview_auth_not_configured"` and `GET /api/admin/login/readiness` returns `ok: false` (booleans only — no secret values).

## Required for staff username/password login (typical)

| Name | Kind | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | var or secret | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | secret | Client / public API |
| `SUPABASE_SERVICE_ROLE_KEY` | secret | Admin login user lookup |
| `ADMIN_SESSION_SECRET` | secret | Sign `fitdog_admin_session` cookie |

Optional emergency Super Admin env alias (same as production): `ADMIN_PASSWORD_HASH` or `ADMIN_PASSWORD` (still requires `ADMIN_SESSION_SECRET`).

`CRON_SECRET` is required on the Worker per `wrangler.jsonc` but does not block admin login.

## Owner / operator setup (no values in chat)

1. Cloudflare dashboard → **Workers & Pages** → **digiwhiteboard** → **Previews** → select the branch Preview (or **Preview base config** to apply to all new Previews).
2. Copy the **same secret names** as production for the table above (paste values only in the dashboard or via Wrangler stdin — never commit).

### Wrangler CLI (from a trusted machine with Cloudflare API token)

Apply to **all** PR Previews (recommended once on `main`):

```bash
npx wrangler preview base-config secret bulk .env.preview-secrets
```

Apply to **one** Preview branch only:

```bash
npx wrangler preview secret bulk .env.preview-secrets --name cursor-team-engagement-lms-transform-0c8d
```

`.env.preview-secrets` is a local file (gitignored) containing `KEY=value` lines — mirror production secret **names** from `.env.example`.

List configured secret names (not values):

```bash
npx wrangler preview base-config secret list
npx wrangler preview secret list --name cursor-team-engagement-lms-transform-0c8d
```

## Pre-flight (no owner password)

After bindings are set and Workers Builds redeploys the Preview:

```bash
curl -sS "https://<preview-host>/api/admin/login/readiness"
# expect: "ok": true, "loginReady": true

curl -sS -X POST "https://<preview-host>/api/admin/login" \
  -H 'content-type: application/json' \
  -d '{"username":"notauser","password":"wrong"}'
# expect: HTTP 401 (not 503)
```

Preview URL for PR #453 is posted on the pull request by the Cloudflare GitHub app (version-specific `*.workers.dev` hostname).

## References

- [Workers Previews — configuration](https://developers.cloudflare.com/workers/previews/configuration/)
- [Wrangler `preview secret`](https://developers.cloudflare.com/workers/wrangler/commands/#preview-secret-put)
- Repo: `wrangler.jsonc` `previews` block (`ENVIRONMENT=preview`, browser automation disabled)