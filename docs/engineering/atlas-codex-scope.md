# Atlas scope and Codex ownership (owner boundary)

This document records the **owner-authorized** split between **digiWhiteboard** (`Lsandwork/digiWhiteboard`, Worker `digiwhiteboard`) and **Atlas** (`ruffops-atlas`), integrated with the permanent operating directive in [OPERATING_DIRECTIVE.md](./OPERATING_DIRECTIVE.md) and [AGENTS.md](../../AGENTS.md) via [PR #448](https://github.com/Lsandwork/digiWhiteboard/pull/448) (merge `5550f121453352cb458bef1046701061f477d8f5`, Dec 2026).

It does **not** create new platform permissions by itself. It tells agents where the owner has already drawn the line.

## What Atlas is

- Separate Cloudflare Worker script: **`ruffops-atlas`**
- Separate codebase (private repo `Lsandwork/ruffops-atlas` when populated)
- Not deployed from this repository’s `wrangler.jsonc` or Workers Builds pipeline for `digiwhiteboard`

## Owner-authorized agent scope

| Work area | Primary agent | Cursor in *this* repo |
| --- | --- | --- |
| digiWhiteboard staff portal, LMS, integrations on `fitdog` / `staff` routes | Cursor (implement) + Codex (verify) | In scope |
| Atlas Worker, Atlas secrets, Atlas DNS/routes | Codex | **Out of scope** unless Codex explicitly directs a coordinated change |

**Codex “Atlas authority”** means independent engineering and production responsibility for the Atlas product boundary above — not a veto over unrelated digiWhiteboard work.

## Cursor must not (unless Codex directs)

- Deploy or promote `ruffops-atlas`
- Change Atlas Worker bindings, secrets, or custom domains/routes
- Treat Atlas health or incidents as owned by digiWhiteboard deploys

## Related digiWhiteboard work

Hostname and marketing investigations that mention Atlas (e.g. subdomains not bound to Atlas) remain **read-only context** for Cursor unless the owner scopes Atlas changes separately.

For the full cross-agent checklist, see [AGENTS.md](../../AGENTS.md).