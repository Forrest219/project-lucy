/**
 * REQ-0273 — persisted operator runtime for controlled downgrade and
 * checkpoint recovery. Isolated UAT and production share the same files
 * under `.ktx-ui/`; the in-memory controllers remain the authority.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { YamlAccessConfig } from "./access-config.js";
import {
  CheckpointRevocationLedger,
  ControlledDowngradeWindow,
  type AuthCheckpointRecord,
  type ChainedRevocationLogEntry,
  type DowngradeSessionState
} from "./row-policy-downgrade.js";

export const ROW_POLICY_RECOVERY_REL = ".ktx-ui/row-policy-recovery.json";

interface PersistedRecoveryState {
  window: DowngradeSessionState | null;
  ledger: ReturnType<CheckpointRevocationLedger["exportState"]>;
  checkpoint: AuthCheckpointRecord | null;
  verifiedPlan: {
    checkpointSeq: number;
    targetEndSeq: number;
    targetEndHash: string;
  } | null;
}

const windowController = new ControlledDowngradeWindow();
const ledger = new CheckpointRevocationLedger();
let checkpoint: AuthCheckpointRecord | null = null;
let verifiedPlan: PersistedRecoveryState["verifiedPlan"] = null;
let loadedRoot: string | null = null;
let recoveryLogUnreadable = false;

function emptyState(): PersistedRecoveryState {
  return {
    window: null,
    ledger: ledger.exportState(),
    checkpoint: null,
    verifiedPlan: null
  };
}

async function persist(projectRoot: string): Promise<void> {
  const filePath = path.join(projectRoot, ROW_POLICY_RECOVERY_REL);
  await mkdir(path.dirname(filePath), { recursive: true });
  const payload: PersistedRecoveryState = {
    window: windowController.exportState(),
    ledger: ledger.exportState(),
    checkpoint,
    verifiedPlan
  };
  await writeFile(filePath, JSON.stringify(payload), { mode: 0o600 });
}

export async function loadRecoveryRuntime(projectRoot: string, options?: { reload?: boolean }): Promise<void> {
  if (!options?.reload && loadedRoot === projectRoot) return;
  const filePath = path.join(projectRoot, ROW_POLICY_RECOVERY_REL);
  recoveryLogUnreadable = false;
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as PersistedRecoveryState;
    windowController.restoreState(parsed.window ?? null);
    ledger.restoreState(parsed.ledger);
    checkpoint = parsed.checkpoint ?? null;
    verifiedPlan = parsed.verifiedPlan ?? null;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: string }).code) : "";
    windowController.restoreState(null);
    ledger.restoreState(emptyState().ledger);
    checkpoint = null;
    verifiedPlan = null;
    if (code !== "ENOENT") recoveryLogUnreadable = true;
  }
  loadedRoot = projectRoot;
}

export function isRecoveryLogUnreadable(): boolean {
  return recoveryLogUnreadable;
}

export function recoveryWindow(): ControlledDowngradeWindow {
  return windowController;
}

export function recoveryLedger(): CheckpointRevocationLedger {
  return ledger;
}

export function currentCheckpoint(): AuthCheckpointRecord | null {
  return checkpoint;
}

export function setCheckpoint(next: AuthCheckpointRecord | null): void {
  checkpoint = next;
}

export function currentVerifiedPlan(): PersistedRecoveryState["verifiedPlan"] {
  return verifiedPlan;
}

export function setVerifiedPlan(next: PersistedRecoveryState["verifiedPlan"]): void {
  verifiedPlan = next;
}

export async function persistRecoveryRuntime(projectRoot: string): Promise<void> {
  await persist(projectRoot);
}

export function assertGovernanceWriteAllowed(): { ok: true } | { ok: false; reason: string } {
  const frozen = windowController.assertRegularGovernanceWriteAllowed();
  if (!frozen.ok) return frozen;
  if (ledger.isFrozen()) return { ok: false, reason: "recovery_cutover_write_frozen" };
  return { ok: true };
}

export async function recordCommittedAccessWrite(
  projectRoot: string,
  config: YamlAccessConfig,
  audit?: { changeType?: string; targetId?: string; idempotencyKey?: string }
): Promise<void> {
  await loadRecoveryRuntime(projectRoot);
  const operationId = audit?.idempotencyKey || `write-${Date.now()}`;
  const targetSubject = audit?.targetId || "access";
  const changeType = audit?.changeType ?? "update_role";
  const opType =
    changeType.includes("delete") ? "delete_role"
      : changeType.includes("narrow") ? "narrow_role"
        : changeType.includes("agent") || changeType.includes("user") ? "revoke_agent"
          : "update_role";
  if (!ledger.isFrozen()) {
    ledger.commitChange(operationId, {
      opType,
      targetSubject,
      targetState: { config }
    });
  }
  await persist(projectRoot);
}

export function resetRecoveryRuntimeForTests(): void {
  windowController.restoreState(null);
  ledger.restoreState(null);
  checkpoint = null;
  verifiedPlan = null;
  loadedRoot = null;
  recoveryLogUnreadable = false;
}

export function applyReplayPayload(config: YamlAccessConfig, entry: ChainedRevocationLogEntry): YamlAccessConfig {
  const stored = entry.canonical_replay_payload.targetState.config;
  if (stored && typeof stored === "object") {
    return JSON.parse(JSON.stringify(stored)) as YamlAccessConfig;
  }
  return config;
}
