import * as Dialog from "@radix-ui/react-dialog";
import { useId, type ReactNode } from "react";

export type ModalDialogSize = "sm" | "md" | "lg";

export type ModalDialogProps = {
  open: boolean;
  onClose: () => void;
  size?: ModalDialogSize;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  "data-testid"?: string;
};

const SIZE_CLASS: Record<ModalDialogSize, string> = {
  sm: "pl-dialog-content--sm",
  md: "pl-dialog-content--md",
  lg: "pl-dialog-content--lg"
};

/**
 * Centered modal dialog primitive (REQ-0123 Batch D).
 * Uses pl-dialog-overlay / pl-dialog-content and the --z-modal stack.
 */
export function ModalDialog({
  open,
  onClose,
  size = "md",
  title,
  description,
  footer,
  children,
  "data-testid": testId = "modal-dialog"
}: ModalDialogProps) {
  const descId = useId();
  const hasDescription = description != null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="pl-dialog-overlay" />
        <Dialog.Content
          className={["pl-dialog-content", SIZE_CLASS[size]].filter(Boolean).join(" ")}
          data-testid={testId}
          data-size={size}
          aria-describedby={hasDescription ? descId : undefined}
        >
          <Dialog.Title className="text-base font-semibold text-fg-default">{title}</Dialog.Title>
          {hasDescription ? (
            <Dialog.Description id={descId} className="text-sm text-fg-muted">
              {description}
            </Dialog.Description>
          ) : null}
          {children != null ? <div className="pl-dialog-body min-h-0 flex-1 overflow-y-auto">{children}</div> : null}
          {footer != null ? <div className="pl-dialog-actions">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
