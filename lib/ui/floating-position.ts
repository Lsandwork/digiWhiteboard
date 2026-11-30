export type FloatingAnchorRect = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type FloatingViewport = {
  width: number;
  height: number;
};

export type FloatingPlacement = "bottom" | "top";

export type FloatingPosition = {
  placement: FloatingPlacement;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

type CalculateFloatingPositionInput = {
  anchor: FloatingAnchorRect;
  viewport: FloatingViewport;
  preferredWidth: number;
  preferredHeight: number;
  margin?: number;
  offset?: number;
  minimumHeight?: number;
};

/**
 * Computes a viewport-safe fixed position for a portalled floating surface.
 * The result is deliberately independent of any ancestor's overflow or stacking
 * context, so it can be shared by dropdowns, popovers, and notification trays.
 */
export function calculateFloatingPosition({
  anchor,
  viewport,
  preferredWidth,
  preferredHeight,
  margin = 12,
  offset = 8,
  minimumHeight = 160
}: CalculateFloatingPositionInput): FloatingPosition {
  const safeWidth = Math.max(0, viewport.width - margin * 2);
  const width = Math.min(preferredWidth, safeWidth);
  const left = clamp(anchor.right - width, margin, Math.max(margin, viewport.width - margin - width));

  const availableBelow = Math.max(0, viewport.height - anchor.bottom - offset - margin);
  const availableAbove = Math.max(0, anchor.top - offset - margin);
  const usableHeight = Math.min(preferredHeight, Math.max(availableAbove, availableBelow));
  const shouldOpenBelow =
    availableBelow >= Math.min(preferredHeight, minimumHeight) || availableBelow >= availableAbove;
  const placement: FloatingPlacement = shouldOpenBelow ? "bottom" : "top";
  const maxHeight = Math.max(0, Math.min(preferredHeight, placement === "bottom" ? availableBelow : availableAbove));
  const top =
    placement === "bottom"
      ? anchor.bottom + offset
      : Math.max(margin, anchor.top - offset - Math.min(preferredHeight, usableHeight));

  return { placement, top, left, width, maxHeight };
}

function clamp(value: number, lower: number, upper: number) {
  return Math.min(Math.max(value, lower), upper);
}
