import { useRef, type RefObject } from "react";

export type OverlayReturnFocusTarget =
  | HTMLElement
  | RefObject<HTMLElement | null>
  | null
  | undefined;

function resolveReturnFocusTarget(target: OverlayReturnFocusTarget): HTMLElement | null {
  if (!target) return null;
  if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement) return target;
  return (target as RefObject<HTMLElement | null>).current ?? null;
}

/**
 * REQ-0214 / SC-05 overlay focus contract.
 *
 * Radix Dialog restores focus to `Dialog.Trigger` by default, which does not
 * exist when an overlay is opened programmatically via `open` state. Capture
 * the element that was focused before the overlay opened and return focus to
 * it on close (including unmount).
 *
 * When the opener can lose focus before the overlay mounts — e.g. a trigger
 * button becomes `disabled` while an async request is pending and the overlay
 * opens only after the request resolves — pass the trigger element (or a ref
 * to it) as `returnFocusTo` so focus still returns to the real entry point.
 */
export function useOverlayFocusReturn(returnFocusTo?: OverlayReturnFocusTarget) {
  const returnFocusRef = useRef<HTMLElement | null>(null);

  return {
    onOpenAutoFocus: () => {
      const explicit = resolveReturnFocusTarget(returnFocusTo);
      if (explicit) {
        returnFocusRef.current = explicit;
        return;
      }
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (active instanceof HTMLElement && active !== document.body) {
        returnFocusRef.current = active;
      }
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (!target || !target.isConnected) return;
      if (target instanceof HTMLButtonElement && target.disabled) return;
      target.focus();
    }
  };
}
