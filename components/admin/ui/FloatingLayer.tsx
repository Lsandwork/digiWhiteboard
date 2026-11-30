"use client";

import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { calculateFloatingPosition, type FloatingPosition } from "@/lib/ui/floating-position";

type AdminOverlayPortalProps = {
  children: React.ReactNode;
  className?: string;
};

/** Renders a floating layer at document.body so app layouts cannot clip it. */
export function AdminOverlayPortal({ children, className = "" }: AdminOverlayPortalProps) {
  if (typeof document === "undefined") return null;
  return createPortal(<div className={`admin-overlay-portal ${className}`.trim()}>{children}</div>, document.body);
}

type UseFloatingLayerOptions = {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  preferredWidth: number;
  preferredHeight: number;
  minimumHeight?: number;
};

/** Keeps a document-body overlay adjacent to its trigger while the viewport scrolls or resizes. */
export function useFloatingLayer({
  open,
  anchorRef,
  panelRef,
  preferredWidth,
  preferredHeight,
  minimumHeight
}: UseFloatingLayerOptions) {
  const [position, setPosition] = useState<FloatingPosition | null>(null);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const panelHeight = panelRef.current?.getBoundingClientRect().height || preferredHeight;
    setPosition(
      calculateFloatingPosition({
        anchor: rect,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        preferredWidth,
        preferredHeight: panelHeight,
        minimumHeight
      })
    );
  }, [anchorRef, minimumHeight, panelRef, preferredHeight, preferredWidth]);

  useLayoutEffect(() => {
    if (!open) return;

    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  const style: CSSProperties = position
    ? {
        top: `${position.top}px`,
        left: `${position.left}px`,
        width: `${position.width}px`,
        maxHeight: `${position.maxHeight}px`
      }
    : { visibility: "hidden" };

  return { style, placement: position?.placement ?? "bottom", updatePosition };
}
