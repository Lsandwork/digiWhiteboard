# RuffOps overlay architecture

Floating UI must not render inside page cards, tables, sticky headers, or nested
scroll containers. Those ancestors can create stacking contexts and clip content.

## Layer hierarchy

| Layer | CSS variable | Intended use |
| --- | --- | --- |
| Ordinary content | `--ruffops-layer-content` | Cards, tables, form controls |
| Sticky UI | `--ruffops-layer-sticky` | Sticky headers and navigation |
| Floating controls | `--ruffops-layer-dropdown` | Portalled dropdowns, popovers, notification trays |
| Dialog backdrop | `--ruffops-layer-dialog-backdrop` | Modal interaction boundary |
| Dialog | `--ruffops-layer-dialog` | Modal content and controls |
| Critical overlay | `--ruffops-layer-critical` | Deliberately prioritized emergency UI |

## Shared implementation

Use `AdminOverlayPortal` and `useFloatingLayer` from
`components/admin/ui/FloatingLayer.tsx` for any new non-modal floating surface.
They render at `document.body`, calculate fixed viewport-safe placement, and
recalculate on every resize or captured scroll event. This prevents clipping by
card overflow and stacking contexts while preserving scroll containers.

Modal dialogs continue to use document-body portals and the dialog layer. Do not
solve a clipping issue by increasing a local `z-index` or by removing an
ancestor's overflow rule without checking that component's scrolling behavior.
