import { useState } from "react";
import type { SemanticAssetValidateResponse } from "../../lib/types";
import { SemanticAssetPublishDrawer } from "./SemanticAssetPublishDrawer";

export type SemanticAssetPublishButtonProps = {
  connectionId?: string;
  schema?: string;
  schemaOptions?: string[];
  label?: string;
  variant?: "primary" | "secondary" | "ghost";
  testId?: string;
  /**
   * REQ-0212／REQ-0271 · when publication write is blocked (waiting / conflict /
   * read error), keep validate/upload open but refuse GR republish submit.
   */
  writeBlocked?: boolean;
  writeBlockedReason?: string;
  /** REQ-0271 · surface drawer dry-run results to the workbench upload zone. */
  onValidationChange?: (validation: SemanticAssetValidateResponse | null) => void;
  onPublished?: () => void;
};

function buttonClass(
  variant: NonNullable<SemanticAssetPublishButtonProps["variant"]>
): string {
  if (variant === "primary") return "pl-btn pl-btn--primary";
  if (variant === "secondary") return "pl-btn pl-btn--secondary";
  return "pl-btn pl-btn--ghost";
}

export function SemanticAssetPublishButton(props: SemanticAssetPublishButtonProps) {
  const {
    connectionId,
    schema,
    schemaOptions,
    label = "上传语义包",
    variant = "secondary",
    testId = "semantic-asset-publish-button",
    writeBlocked = false,
    writeBlockedReason,
    onValidationChange,
    onPublished
  } = props;
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={buttonClass(variant)}
        onClick={() => setOpen(true)}
        data-testid={testId}
        data-connection={connectionId}
        data-schema={schema}
        title={writeBlocked ? writeBlockedReason : undefined}
      >
        {label}
      </button>
      <SemanticAssetPublishDrawer
        open={open}
        onClose={() => setOpen(false)}
        writeBlocked={writeBlocked}
        {...(writeBlockedReason ? { writeBlockedReason } : {})}
        onValidationChange={onValidationChange}
        onPublished={() => {
          onPublished?.();
        }}
        {...(connectionId ? { defaultConnectionId: connectionId } : {})}
        {...(schema ? { defaultSchema: schema } : {})}
      />
    </>
  );
}
