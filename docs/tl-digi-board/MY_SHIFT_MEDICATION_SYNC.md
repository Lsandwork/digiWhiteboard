# My Shift ↔ TL medication sync

My Shift care **medications** rows come from the same Supabase snapshot as the Team Lead Digi Board (`tl_digi_board_snapshots`), not a separate placeholder table.

## Refresh paths

| Path | When |
| --- | --- |
| `workers/scheduler` → `POST /api/internal/scheduler/dispatch` → `GET /api/cron/tl-digi-board-sync` | Production minute cadence when `CLOUDFLARE_CRONS_ENABLED=true` on **both** scheduler and app Workers, plus `CRON_SECRET`, `SCHEDULER_DISPATCH_SECRET`, `APP_DISPATCH_URL`. |
| Public TL board `GET /api/boards/tl-alerts-reminders` | Background `getTlDigiBoardSnapshot({ forceRefresh: true })` when snapshot is delayed/stale. |
| My Shift ops snapshot | Fast build (~7s budget): `loadTlDigiBoardForMyShift` reads Supabase only (no blocking TL Gingr await). Client GET abort **12s**; KPIs/team render from snapshot while meds may show stale copy until background sync completes. |
| Background med sync | When stale: server schedules `awaitTlDigiBoardMedicationSyncForMyShift` via Workers `waitUntil` on `GET /api/admin/ops-command-center` (preview has `CLOUDFLARE_CRONS_ENABLED=false`; prod uses scheduler job `tl-digi-board-sync` → `/api/cron/tl-digi-board-sync`). Client may also `POST /api/admin/my-shift/tl-medication-sync` then `GET ?refresh=1` — none of this blocks the 7s snapshot. |
| `POST /api/admin/my-shift/tl-medication-sync` | Explicit authenticated await (same Gingr path as builder). |

Cron route skips Gingr calls outside cast TV hours (overnight standby). That does **not** explain multi-day stale snapshots; a disabled scheduler or missing `TL_GINGR_KEY` / `GINGR_API_KEY` does.

## Keys

- `TL_GINGR_KEY` (preferred) or `GINGR_API_KEY` — Users API medication pulls (`lib/tl-digi-board/gingr-auth.ts`).
- My Shift **allergies / feedings** use live floor (`GINGR_API_KEY` + `live_transition_dogs`), independent of TL med sync.

## Verification

```bash
npx tsx scripts/run-tl-digi-board-sync-twice.ts
```

Requires service Supabase env and a configured Gingr key. Expect two cycles with updated `meta.lastSuccessfulSyncAt` and `meta.lastAttemptAt` (no fabricated timestamps).