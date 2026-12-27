"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";

interface DialogEntry {
  id: number;
  close: () => void;
}

const dialogStack: DialogEntry[] = [];
let nextDialogId = 1;

/** True while any sheet / modal is open. Keyboard shortcuts in the feed check this. */
export function isDialogOpen(): boolean {
  return dialogStack.length > 0;
}

/** Close only the topmost sheet / modal. Used by the Android back button. */
export function closeTopDialog(): boolean {
  const top = dialogStack[dialogStack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/**
 * Shared dialog behaviour: Escape closes only the topmost dialog, focus moves to
 * the close button, Tab is trapped, and focus is restored on unmount.
 */
export function useDialog(onClose: () => void) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const idRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const id = nextDialogId++;
    idRef.current = id;
    dialogStack.push({ id, close: () => onCloseRef.current() });
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      if (dialogStack[dialogStack.length - 1]?.id === id) closeButtonRef.current?.focus();
    }, 40);

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1]?.id !== id) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
      const index = dialogStack.findIndex((entry) => entry.id === id);
      if (index !== -1) dialogStack.splice(index, 1);
      previous?.focus?.();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    if (dialogStack[dialogStack.length - 1]?.id !== idRef.current) return;
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return { panelRef, closeButtonRef, onKeyDown };
}
