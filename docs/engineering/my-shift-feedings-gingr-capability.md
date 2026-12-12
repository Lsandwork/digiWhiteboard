# My Shift V2 — Gingr feeding data capability

**Scope:** PR #454 care panel “Feedings Today” on My Shift V2 (`lib/ops-command-center/my-shift-care.ts`).

## What RuffOps already has

- **Live floor sync** (`lib/ops-command-center/live-floor.ts`) pulls Gingr reservation payloads for checked-in dogs (boarding, daycare, training, etc.).
- **`enrichOnSiteCareFields`** (`lib/ops-command-center/my-shift-floor-enrich.ts`), invoked from `snapshot.ts` with a **2.5s** budget in parallel with team-on-shift loading, supplements floor dogs from existing `live_transition_dogs` rows (notes, flags, `raw_payload`) and capped best-effort `getAnimal` calls when reservation JSON omits feeding text.
- Reservation records include **free-text** feeding fields on warnings / notes (for example `warnings.feeding`, `notes.feeding_notes`, and normalized live-board `feeding_notes` when present).
- **Team Lead digi board** medication sync is separate (`lib/tl-digi-board/*`); there is **no** parallel structured “meal schedule” module in TL snapshot today.

## What Gingr does not expose in this integration

- No first-class **per-meal timetable** (AM/PM slots with authoritative “due / administered” states) is consumed from Gingr APIs in digiWhiteboard.
- My Shift therefore shows **on-file feeding instructions** per on-site dog when text exists on the reservation snapshot, labeled **“On file”** — not fabricated schedule rows or counts.

## UI honesty rules

| State | User-facing behavior |
| --- | --- |
| `GINGR_API_KEY` missing on Preview | Allergy + feeding panels show configuration error; **never** “zero dogs / no notes”. |
| Floor sync OK, no feeding text | “No feeding instructions on Gingr reservations for dogs currently on site.” |
| Floor sync OK, text present | One row per dog with instructions; boarding dogs included via live floor `onSite`. |
| Rate limit / stale | Independent sync footnote + stale banner on the affected panel. |

## Preview secret (name only)

| Binding | Preview name |
| --- | --- |
| `GINGR_API_KEY` | `cursor-my-shift-v2-05d4` |

Dashboard: [digiwhiteboard → `cursor-my-shift-v2-05d4` Preview](https://dash.cloudflare.com/?to=/92fb0913f0524559152da6b3817bfd5f/workers/services/view/digiwhiteboard/production/previews/cursor-my-shift-v2-05d4)

After adding the secret, push a commit on `cursor/my-shift-v2-05d4` so Workers Builds uploads a version that binds it.

## Evidence

- Live floor mapper: `mapFloorDog` reads feeding-related keys from Gingr reservation warnings/notes.
- Staff live board allowlist tests reference `feeding_notes` on Gingr-shaped records (`scripts/test-staff-live-board-allowlist.ts`).
- No `feeding` schedule builder exists under `lib/tl-digi-board/` (medication windows only).

### Preview `7dc7e74d` (`366b85cb`, 2026-12-12 PT)

Authenticated acceptance snapshot with **`liveFloor.error: null`**, **`onSite: 37`**, **`allergies.rows: 11`**, **`feedingInstructionsOnSite: 0`**, **`feedings.rows: 0`**.

| Gingr / data path | Endpoint or table | Feeding text found |
| --- | --- | --- |
| Live floor | `POST /api/v1/reservations` (`loadLiveFloor` in `lib/ops-command-center/live-floor.ts`) | **0** on-site dogs with `feedingInstructions` after mapper + deep scan |
| Animal enrich | `GET /api/v1/animals` (`enrichOnSiteCareFields`, max 8 calls) | **0** |
| Live board cache | Supabase `live_transition_dogs` | **0** |

**Missing integration:** no read-only consumer for a Gingr **per-meal feeding schedule** or **feeding administration** API (unlike medications via TL board + `get_medication_report_history` in `lib/tl-digi-board/gingr-medication-report.ts`).

**Status:** still **`BLOCKED_GINGR_CAPABILITY`** until owner Try Live Gingr walkthrough — do not mark feedings complete in acceptance reports.

## Owner Try Live Gingr walkthrough (read-only checklist)

Use this when the owner is ready; capture screens or notes only — no prod writes.

1. Log into **live Gingr** (not Preview Worker).
2. **Boarding check-in** for an FDC dog: where staff enter **feeding instructions** (field names, meal times, portions).
3. Open **Feeding Report** (or equivalent): where **scheduled meals** and **administration/completion** live for today.
4. Note whether Partner API endpoints (`get_feeding_report`, `get_feeding_report_history`, `get_feeding_info`) expose the same structure seen in UI, or only free-text elsewhere.
5. Deliverable for engineering: which UI field or report export should map to My Shift **Feedings Today** read-only rows (or confirm handoff-only forever).

Preview for PR #454: **https://99e3c7f8-digiwhiteboard.lsand-work.workers.dev** (supersedes `06cafccc`).