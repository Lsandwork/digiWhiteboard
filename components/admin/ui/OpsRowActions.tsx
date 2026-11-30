"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Eye, MoreHorizontal } from "lucide-react";
import { AdminOverlayPortal, useFloatingLayer } from "@/components/admin/ui/FloatingLayer";

export type OpsRowMenuItem = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};

type OpsRowActionsProps = {
  busy: boolean;
  onDetail: () => void;
  /** Kept for call-site compatibility — Resolve lives in the overflow menu for a clean row. */
  onResolve?: () => void;
  resolveLabel?: string;
  menuItems: OpsRowMenuItem[];
  className?: string;
};

export function OpsRowActions({
  busy,
  onDetail,
  onResolve,
  resolveLabel = "Resolve",
  menuItems,
  className
}: OpsRowActionsProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const resolveItem: OpsRowMenuItem | null = onResolve
    ? {
        label: resolveLabel,
        onClick: onResolve
      }
    : null;

  const items = resolveItem
    ? [resolveItem, ...menuItems.filter((item) => item.label.toLowerCase() !== resolveLabel.toLowerCase())]
    : menuItems;
  const { style } = useFloatingLayer({
    open,
    anchorRef: triggerRef,
    panelRef,
    preferredWidth: 176,
    preferredHeight: Math.min(360, Math.max(96, items.length * 42 + 12)),
    minimumHeight: 96
  });

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={`crossover-row-actions${className ? ` ${className}` : ""}`}>
      <button
        type="button"
        className="fitdog-action-icon-btn"
        disabled={busy}
        aria-label="View details"
        title="View details"
        onClick={onDetail}
      >
        <Eye aria-hidden className="h-[1.1rem] w-[1.1rem]" />
      </button>
      <div className="crossover-more-menu">
        <button
          type="button"
          className="fitdog-action-icon-btn"
          disabled={busy}
          aria-label="More actions"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          ref={triggerRef}
          title="More actions"
          onClick={() => setOpen((value) => !value)}
        >
          <MoreHorizontal aria-hidden className="h-[1.1rem] w-[1.1rem]" />
        </button>
        {open ? <AdminOverlayPortal>
          <div id={menuId} className="crossover-more-menu__panel" role="menu" ref={panelRef} style={style}>
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="crossover-more-menu__item"
                disabled={busy || item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </AdminOverlayPortal> : null}
      </div>
    </div>
  );
}
