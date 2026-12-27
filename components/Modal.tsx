"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/lib/useDialog";
import { CloseIcon } from "./icons";

interface ModalProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}

export function Modal({ title, onClose, children, footer, width = 420 }: ModalProps) {
  const { panelRef, closeButtonRef, onKeyDown } = useDialog(onClose);
  const headingId = useId();
  const target = typeof document === "undefined" ? null : document.getElementById("flashtok-root");
  if (!target) return null;

  return createPortal(
    <div className="modal-layer">
      <div className="modal-backdrop" onMouseDown={onClose} aria-hidden="true" />
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        style={{ maxWidth: width }}
        ref={panelRef}
        onKeyDown={onKeyDown}
        tabIndex={-1}
      >
        <header className="modal-head">
          <h2 id={headingId}>{title}</h2>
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
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    target,
  );
}
