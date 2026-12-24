import { useRef } from "react";

/**
 * REQ-0214 / SC-05 overlay focus contract.
 *
 * Radix Dialog restores focus to `Dialog.Trigger` by default, which does not
 * exist when an overlay is opened programmatically via `open` state. Capture
 * the element that was focused before the overlay opened and return focus to
 * it on close (including unmount).
 */
export function useOverlayFocusReturn() {
  const returnFocusRef = useRef<HTMLElement | null>(null);

  return {
    onOpenAutoFocus: () => {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (active instanceof HTMLElement && active !== document.body) {
        returnFocusRef.current = active;
      }
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && target.isConnected) {
        target.focus();
      }
    }
  };
}
