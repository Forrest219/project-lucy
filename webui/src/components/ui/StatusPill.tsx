import type { HTMLAttributes, ReactNode } from "react";

export type StatusPillTone = "neutral" | "info" | "success" | "warning" | "danger";
export type StatusPillVariant = "soft" | "outline";
export type StatusPillSize = "xs" | "sm";

export type StatusPillProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  tone?: StatusPillTone;
  variant?: StatusPillVariant;
  size?: StatusPillSize;
  children: ReactNode;
};

const SOFT_TONE: Record<StatusPillTone, string> = {
  neutral: "bg-bg-muted text-fg-muted",
  info: "bg-info-soft text-info-strong",
  success: "bg-success-soft text-success-strong",
  warning: "bg-warning-soft text-warning-strong",
  danger: "bg-danger-soft text-danger-strong"
};

const OUTLINE_TONE: Record<StatusPillTone, string> = {
  neutral: "border-border-default bg-bg-surface text-fg-muted",
  info: "border-info-strong bg-bg-surface text-info-strong",
  success: "border-success-strong bg-bg-surface text-success-strong",
  warning: "border-warning-strong bg-bg-surface text-warning-strong",
  danger: "border-danger-strong bg-bg-surface text-danger-strong"
};

const SIZE_CLASS: Record<StatusPillSize, string> = {
  xs: "px-1.5 py-0.5 text-[10px] font-semibold",
  sm: "px-2 py-0.5 text-xs font-medium"
};

/**
 * Status / metadata badge primitive (REQ-0123 Batch D).
 * soft → rounded-pill status chip; outline → rounded-sm font-mono metadata tag.
 */
export function StatusPill({
  tone = "neutral",
  variant = "soft",
  size = "sm",
  className,
  children,
  ...rest
}: StatusPillProps) {
  const shape =
    variant === "soft"
      ? "inline-flex items-center rounded-pill"
      : "inline-flex items-center rounded-sm border font-mono";
  const toneClass = variant === "soft" ? SOFT_TONE[tone] : OUTLINE_TONE[tone];
  const classes = [shape, SIZE_CLASS[size], toneClass, className].filter(Boolean).join(" ");

  return (
    <span {...rest} className={classes} data-tone={tone} data-variant={variant} data-size={size}>
      {children}
    </span>
  );
}
