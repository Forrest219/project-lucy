import type { ReactNode } from "react";

export type EmptyStateKind = "no-data" | "no-match";

export type EmptyStateProps = {
  kind: EmptyStateKind;
  title: ReactNode;
  description?: ReactNode;
  /** Primary CTA or clear-filters control. */
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
};

/**
 * Empty-state primitive (REQ-0123 Batch C).
 * Distinguishes initial empty (`no-data`) from filter miss (`no-match`).
 */
export function EmptyState({
  kind,
  title,
  description,
  action,
  className,
  "data-testid": testId = "empty-state"
}: EmptyStateProps) {
  const classes = ["pl-empty-state", `pl-empty-state--${kind}`, className].filter(Boolean).join(" ");
  return (
    <div className={classes} data-kind={kind} data-testid={testId} role="status">
      <div className="pl-empty-state__title">{title}</div>
      {description != null ? (
        <div className="pl-empty-state__description">{description}</div>
      ) : null}
      {action != null ? <div className="pl-empty-state__action">{action}</div> : null}
    </div>
  );
}
