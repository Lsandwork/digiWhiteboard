# Vercel deployment automation (disconnected)

Production **DigiWhiteboard** ships on **Cloudflare Workers** (`wrangler.jsonc`, Workers Builds). The root **`vercel.json`** file was removed so the repository no longer advertises a Vercel Next.js build or Vercel-hosted crons.

## What remains in the repo (intentional)

| Item | Why |
|------|-----|
| `@vercel/analytics` in `app/layout.tsx` | Optional client analytics (not deploy automation) |
| `lib/cron-auth.ts` `x-vercel-cron` dev fallback | Local/preview cron testing only; production requires `CRON_SECRET` |
| `scripts/push-*-vercel-env.sh` | **Deprecated** — kept as historical reference; use Cloudflare Workers dashboard / Workers Builds env for production vars |
| `docs/infrastructure/legacy-vercel-crons.json` | Archive of former `vercel.json` cron paths |

## Owner action (GitHub / Vercel UI — not in git)

To stop the failing **Vercel** check on pull requests:

1. Vercel dashboard → project linked to this GitHub repo → **Settings** → disconnect or delete the project.
2. GitHub → repository **Settings** → **Integrations** / installed **Vercel** app → remove access for this repo if no longer needed.

Do **not** weaken branch protection; the authoritative gate is **GitHub Actions** `CI / Typecheck, tests, build`.