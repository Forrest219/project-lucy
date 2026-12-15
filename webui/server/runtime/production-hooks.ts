// The customer image ships only inert hooks. Test routes, fault controls and
// fixtures are resolved by the development package's imports map exclusively.
export class AuditTestFaultError extends Error {}
const inactive = () => false;
const noop = () => {};
export {
  inactive as auditTestFaultsEnabled,
  inactive as consumeCommitGateOversize,
  inactive as consumeLedgerAdmitFailure,
  inactive as consumeResponsePrepareFailure,
  inactive as consumeResponseWriteFailure,
  inactive as consumeTerminalWriteFailure,
  inactive as projectionSchedulerPaused,
  noop as consumeUpstreamRoute,
  noop as hitAuditTestStopPoint,
  noop as noteAuditOrderDone,
  noop as registerAuditTestFaultRoutes,
  noop as registerAuditTestReconcileRoutes,
  noop as registerIorUatFixtures,
  noop as registerOpsStepUatRoutes
};
export const enterAuditTestProjectionWrite = async () => noop;
export const awaitAuditOrderTurn = async () => {};
export const awaitRoleSaveUatPreCommitHold = async () => {};
export const opsStepUatBusyError = (message: string) => new Error(message);
