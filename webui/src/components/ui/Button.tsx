import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
export type ButtonSize = "sm" | "md" | "lg";

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** When set, button is aria-disabled (still focusable) and clicks are swallowed. */
  disabledReason?: string;
  disabled?: boolean;
  children: ReactNode;
};

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "pl-btn pl-btn--primary",
  secondary: "pl-btn pl-btn--secondary",
  ghost: "pl-btn pl-btn--ghost",
  danger: "pl-btn pl-btn--danger",
  "danger-ghost": "pl-btn pl-btn--danger-ghost"
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "pl-btn--sm",
  md: "",
  lg: "pl-btn--lg"
};

/**
 * Semantic button primitive (REQ-0123 Batch A).
 * Prefer this over hand-assembling `pl-btn` class strings in new pages.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    loading = false,
    disabledReason,
    disabled = false,
    className,
    children,
    type = "button",
    onClick,
    ...rest
  },
  ref
) {
  const blocked = Boolean(disabledReason);
  const nativeDisabled = disabled || loading;
  const classes = [VARIANT_CLASS[variant], SIZE_CLASS[size], className].filter(Boolean).join(" ");

  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={classes}
      disabled={nativeDisabled}
      aria-disabled={blocked ? "true" : undefined}
      aria-busy={loading || undefined}
      data-loading={loading ? "true" : undefined}
      title={disabledReason ?? rest.title}
      onClick={(event) => {
        if (blocked || loading || disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {children}
    </button>
  );
});
