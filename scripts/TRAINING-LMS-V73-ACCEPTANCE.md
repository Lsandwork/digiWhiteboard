# Training LMS v73 — supported production acceptance runners

**Canonical portal:** https://fitdog.ruffops.com  
**Runtime guards:** `lib/training-lms/acceptance-stages.ts` (`runAcceptancePipeline`, `runDestructiveQaCleanupPhase`)

## Supported entrypoints (from repo root)

| Script | Role |
|--------|------|
| `node scripts/v73-pw-acceptance.mjs` | Full pipeline (SA browser → staff → optional `--cleanup`) |
| `node scripts/v73-pw-browser-run.js` | Super Admin stage only; **never** runs destructive cleanup |
| `node scripts/v73-pw-staff-resume.mjs` | Resume staff stage; `--cleanup` runs guarded teardown |
| `node scripts/training-lms-acceptance-emergency-cleanup.mjs --authorized-emergency` | Owner-only bypass (not normal acceptance) |

**Unsupported:** ad-hoc copies under `/tmp` or any runner that does not import `acceptance-stages.ts` — they skip persisted state and staff-stage gates.

## Local state (gitignored)

Path: `.acceptance/training-lms-pipeline-state.json` (override with `--state=`)

Interrupting a run leaves QA fixtures active until staff completes and cleanup runs (or emergency cleanup).

## Flags

- `--dry-run` (default on acceptance.mjs): log stage hooks without production APIs
- `--live`: owner-authorized production hooks (wire in `training-lms-v73-stage-hooks.ts`)
- `--cleanup` / `--cleanup-only`: destructive QA teardown via `runDestructiveQaCleanupPhase` only when allowed