import { useEffect, type RefObject } from "react";

/**
 * REQ-0123 Batch D / P2-02: on list/search pages, `/` focuses the primary
 * search input. Ignores the shortcut while the user is already typing in an
 * editable field (input / textarea / select / contenteditable).
 */
export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

export function useSlashFocusSearch(inputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.repeat) return;
      if (isEditableKeyboardTarget(event.target)) return;
      const input = inputRef.current;
      if (!input || input.disabled || input.readOnly) return;
      event.preventDefault();
      input.focus();
      if (typeof input.select === "function") {
        input.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inputRef]);
}

/** Quiet kbd hint rendered next to a primary search field. */
export function SearchSlashHint() {
  return (
    <kbd className="pl-search-slash-hint" aria-hidden="true" data-testid="search-slash-hint">
      /
    </kbd>
  );
}
