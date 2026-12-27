"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/lib/useDialog";
import { CloseIcon } from "./icons";

interface SheetProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  full?: boolean;
  className?: string;
}

export function Sheet({
  title,
  subtitle,
  actions,
  onClose,
  children,
  footer,
  full = false,
  className = "",
}: SheetProps) {
  const { panelRef, closeButtonRef, onKeyDown } = useDialog(onClose);
  const headingId = useId();
  const target = typeof document === "undefined" ? null : document.getElementById("flashtok-root");
  if (!target) return null;

  return createPortal(
    <div className="sheet-layer">
      <div className="sheet-backdrop" onMouseDown={onClose} aria-hidden="true" />
      <section
        className={`sheet ${full ? "sheet-full" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "弹层"}
        aria-labelledby={typeof title === "string" ? undefined : headingId}
        ref={panelRef}
        onKeyDown={onKeyDown}
        tabIndex={-1}
      >
        <div className="sheet-handle" aria-hidden="true" />
        {(title || actions) && (
          <header className="sheet-head">
            <div className="sheet-head-text">
              {title && (
                <h2 className="sheet-title" id={headingId}>
                  {title}
                </h2>
              )}
              {subtitle && <p className="sheet-subtitle">{subtitle}</p>}
            </div>
            {actions && <div className="sheet-head-actions">{actions}</div>}
            <button
              type="button"
              className="icon-btn"
              aria-label="关闭"
              ref={closeButtonRef}
              onClick={onClose}
            >
              <CloseIcon size={19} />
            </button>
          </header>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </section>
    </div>,
    target,
  );
}
