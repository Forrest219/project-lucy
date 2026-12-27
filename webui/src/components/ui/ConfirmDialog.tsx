import * as Dialog from "@radix-ui/react-dialog";
import { useId, useState, type ReactNode } from "react";
import { Button } from "./Button";
import { useOverlayFocusReturn, type OverlayReturnFocusTarget } from "./useOverlayFocusReturn";

export type ConfirmDialogTone = "danger" | "warning";

export type ConfirmDialogProps = {
  open: boolean;
  tone?: ConfirmDialogTone;
  title: ReactNode;
  /** Use on confirmations that repeat exact object IDs in multiple fields. */
  translate?: "no";
  description: ReactNode;
  impactItems?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  /** When set, confirm stays disabled until the typed text matches exactly. */
  requireTextMatch?: string;
  pending?: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  /** Explicit opener to focus on close (for async-opened confirms whose trigger loses focus). */
  returnFocusTo?: OverlayReturnFocusTarget;
  "data-testid"?: string;
};

/**
 * Radix-based confirm dialog replacing native `window.confirm` (REQ-0123 Batch A).
 * Call sites migrate in Batch B; this primitive is the only approved new path.
 */
export function ConfirmDialog({
  open,
  tone = "danger",
  title,
  translate,
  description,
  impactItems,
  confirmLabel,
  cancelLabel = "取消",
  requireTextMatch,
  pending = false,
  onConfirm,
  onOpenChange,
  returnFocusTo,
  "data-testid": testId = "confirm-dialog"
}: ConfirmDialogProps) {
  const descId = useId();
  const focusReturn = useOverlayFocusReturn(returnFocusTo);
  const [typed, setTyped] = useState("");
  const matchOk = !requireTextMatch || typed === requireTextMatch;
  const confirmVariant = tone === "danger" ? "danger" : "primary";

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) setTyped("");
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="pl-dialog-overlay" />
        <Dialog.Content
          className={translate === "no" ? "pl-dialog-content notranslate" : "pl-dialog-content"}
          translate={translate}
          data-testid={testId}
          aria-modal="true"
          aria-describedby={descId}
          onOpenAutoFocus={focusReturn.onOpenAutoFocus}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <Dialog.Title className="text-base font-semibold text-fg-default">{title}</Dialog.Title>
          <Dialog.Description id={descId} className="mt-2 text-sm text-fg-muted">
            {description}
          </Dialog.Description>

          {impactItems && impactItems.length > 0 ? (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-fg-default" data-testid={`${testId}-impact`}>
              {impactItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}

          {requireTextMatch ? (
            <label className="mt-4 grid gap-1 text-sm">
              <span className="text-fg-muted">
                请输入 <code className="notranslate" translate="no">{requireTextMatch}</code> 以确认
              </span>
              <input
                className="pl-input"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                disabled={pending}
                data-testid={`${testId}-match-input`}
                autoComplete="off"
              />
            </label>
          ) : null}

          <div className="pl-dialog-actions mt-6 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="ghost" disabled={pending} data-testid={`${testId}-cancel`}>
                {cancelLabel}
              </Button>
            </Dialog.Close>
            <Button
              variant={confirmVariant}
              disabled={pending || !matchOk}
              loading={pending}
              onClick={onConfirm}
              data-testid={`${testId}-confirm`}
            >
              {pending ? "处理中…" : confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
