/**
 * Restricted UI primitives (REQ-0123).
 * Prefer importing from this barrel in new / renovated pages.
 */

export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./Button";
export {
  ConfirmDialog,
  type ConfirmDialogProps,
  type ConfirmDialogTone
} from "./ConfirmDialog";
export {
  ConfirmDialogHost,
  confirmApi,
  requestConfirm,
  type RequestConfirmOptions
} from "./confirmBridge";

export { PageHeader, type PageHeaderProps } from "../PageHeader";
export { AsyncRegion, asyncStatus, useDelayedFlag, ASYNC_REGION_HINT_DELAY_MS, type AsyncRegionStatus } from "../AsyncRegion";
