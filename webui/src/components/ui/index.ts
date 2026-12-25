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

export {
  DataGrid,
  DataGridShell,
  SortableTh,
  compareDataGridValues,
  sortByDataGridState,
  toggleDataGridSort,
  useDataGridSortState,
  type DataGridAlign,
  type DataGridColumn,
  type DataGridProps,
  type DataGridShellProps,
  type DataGridSortDirection,
  type DataGridSortState,
  type SortableThProps
} from "./DataGrid";

export { EmptyState, type EmptyStateKind, type EmptyStateProps } from "./EmptyState";

export { MetricCard, type MetricCardProps, type MetricCardTone } from "../MetricCard";

export {
  ModalDialog,
  type ModalDialogProps,
  type ModalDialogSize
} from "./ModalDialog";

export {
  SideDrawer,
  type SideDrawerProps,
  type SideDrawerSize
} from "./SideDrawer";

export {
  StatusPill,
  type StatusPillProps,
  type StatusPillSize,
  type StatusPillTone,
  type StatusPillVariant
} from "./StatusPill";

export { PageHeader, type PageHeaderProps } from "../PageHeader";
export { AsyncRegion, asyncStatus, useDelayedFlag, ASYNC_REGION_HINT_DELAY_MS, type AsyncRegionStatus } from "../AsyncRegion";
export { useOverlayFocusReturn, type OverlayReturnFocusTarget } from "./useOverlayFocusReturn";
