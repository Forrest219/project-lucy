/**
 * REQ-0377 compile module public surface (Batch 1: T1 + T2a).
 */
export * from "./constants.js";
export * from "./tool-schema.js";
export * from "./arguments.js";
export * from "./disclosure.js";
export * from "./evidence.js";
export * from "./literals.js";
export * from "./planner.js";
export * from "./dialect-ast.js";
export * from "./runner.js";
export {
  COMPILE_INVALIDATION_LEDGER_REL,
  compileInvalidationSourceKey,
  registerCompileInvalidationHook,
  hasCompileInvalidationHooks,
  getCompileInvalidationSequence,
  getCompileGlobalInvalidationSequence,
  notifyCompileDependencyChanging,
  invalidateCompileDisclosuresForSources,
  invalidateAllCompileDisclosures,
  getCompileSourceInvalidationFact,
  checkCompileConfirmationInvalidation,
  acknowledgeCompileSourceConfirmation,
  clearCompileSourceAcknowledgment,
  compileSourcesOfRoleSelectors,
  invalidateCompileDisclosuresForRoleMutation,
  getCompileInvalidationLedgerSnapshot,
  setCompileInvalidationProjectRoot,
  loadCompileInvalidationLedger,
  flushCompileInvalidationLedger,
  resetCompileInvalidationStateForTests,
  type CompileInvalidationKind,
  type CompileInvalidationEvent,
  type CompileInvalidationHook,
  type CompileSourceInvalidationFact,
  type CompileInvalidationLedgerFile,
  type CompileInvalidationCheck,
  type CompileScopedRoleShape,
  type CompileRoleAffectedSources
} from "./invalidation.js";
export * from "./preview-token.js";
export * from "./admin.js";
export * from "./semantic-invalidation.js";
export * from "./transfer.js";
export * from "./rollback-preflight.js";
export * from "./raw-envelope.js";
export * from "./barrier.js";
export * from "./usage.js";
export * from "./audit-columns.js";
export * from "./handler.js";
