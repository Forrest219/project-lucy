import * as Dialog from "@radix-ui/react-dialog";
import { useId, type ReactNode } from "react";
import { useOverlayFocusReturn, type OverlayReturnFocusTarget } from "./useOverlayFocusReturn";

export type SideDrawerSize = "sm" | "md" | "lg";

export type SideDrawerProps = {
  open: boolean;
  onClose: () => void;
  /** Disables the close button and ignores Esc / overlay dismissal while an action is in flight. */
  closeDisabled?: boolean;
  size?: SideDrawerSize;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  /** Explicit opener to focus on close (for async-opened overlays whose trigger loses focus). */
  returnFocusTo?: OverlayReturnFocusTarget;
  "data-testid"?: string;
};

const SIZE_CLASS: Record<SideDrawerSize, string> = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl"
};

/**
 * Right-anchored drawer primitive (REQ-0123 Batch D).
 * Uses pl-drawer-overlay / pl-drawer-panel and the --z-drawer stack.
 */
export function SideDrawer({
  open,
  onClose,
  closeDisabled = false,
  size = "md",
  title,
  description,
  footer,
  children,
  returnFocusTo,
  "data-testid": testId = "side-drawer"
}: SideDrawerProps) {
  const descId = useId();
  const hasDescription = description != null;
  const focusReturn = useOverlayFocusReturn(returnFocusTo);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !closeDisabled) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="pl-drawer-overlay" />
        <Dialog.Content
          className={["pl-drawer-panel", SIZE_CLASS[size]].filter(Boolean).join(" ")}
          data-testid={testId}
          data-size={size}
          aria-modal="true"
          aria-describedby={hasDescription ? descId : undefined}
          onOpenAutoFocus={focusReturn.onOpenAutoFocus}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
        >
          <header className="pl-drawer-header">
            <div className="grid min-w-0 gap-1">
              <Dialog.Title className="text-base font-semibold text-fg-default">{title}</Dialog.Title>
              {hasDescription ? (
                <Dialog.Description id={descId} className="text-sm text-fg-muted">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              type="button"
              disabled={closeDisabled}
              className="pl-btn pl-btn--ghost pl-drawer-close"
              aria-label="关闭"
              data-testid={`${testId}-close`}
            >
              ×
            </Dialog.Close>
          </header>
          {children != null ? <div className="pl-drawer-body">{children}</div> : null}
          {footer != null ? <div className="pl-drawer-footer">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
