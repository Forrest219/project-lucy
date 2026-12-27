import { useEffect, useState, type ReactNode } from "react";
import { ConfirmDialog, type ConfirmDialogTone } from "./ConfirmDialog";

export type RequestConfirmOptions = {
  title: string;
  translate?: "no";
  description: ReactNode;
  impactItems?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: ConfirmDialogTone;
  requireTextMatch?: string;
  "data-testid"?: string;
};

type PendingConfirm = RequestConfirmOptions & {
  resolve: (value: boolean) => void;
};

type HostController = {
  present: (request: PendingConfirm) => void;
};

let hostController: HostController | null = null;

/**
 * Mutable delegate so unit tests can `vi.spyOn(confirmApi, "requestConfirm")`
 * even when callers import the named `requestConfirm` binding.
 */
export const confirmApi = {
  requestConfirm(options: RequestConfirmOptions): Promise<boolean> {
    if (!hostController) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      hostController!.present({ ...options, resolve });
    });
  }
};

/**
 * Async confirm for non-React / capture-phase guards (REQ-0123 Batch B).
 * Requires `<ConfirmDialogHost />` mounted once in the App shell.
 * Resolves `true` on confirm, `false` on cancel / dismiss / missing host.
 */
export function requestConfirm(options: RequestConfirmOptions): Promise<boolean> {
  return confirmApi.requestConfirm(options);
}

/** Mount once near App root so `requestConfirm` can open ConfirmDialog. */
export function ConfirmDialogHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  useEffect(() => {
    hostController = {
      present(request) {
        setPending((current) => {
          if (current) {
            current.resolve(false);
          }
          return request;
        });
      }
    };
    return () => {
      hostController = null;
      setPending((current) => {
        current?.resolve(false);
        return null;
      });
    };
  }, []);

  function settle(value: boolean) {
    setPending((current) => {
      current?.resolve(value);
      return null;
    });
  }

  return (
    <ConfirmDialog
      open={Boolean(pending)}
      tone={pending?.tone ?? "danger"}
      title={pending?.title ?? ""}
      translate={pending?.translate}
      description={pending?.description ?? ""}
      impactItems={pending?.impactItems}
      confirmLabel={pending?.confirmLabel ?? "确认"}
      cancelLabel={pending?.cancelLabel}
      requireTextMatch={pending?.requireTextMatch}
      onConfirm={() => settle(true)}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
      data-testid={pending?.["data-testid"] ?? "confirm-dialog"}
    />
  );
}
