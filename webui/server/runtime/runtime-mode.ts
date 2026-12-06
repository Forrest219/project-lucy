/**
 * REQ-0171 Wave 4a — product runtime mode (TypeScript mirror of
 * `scripts/runtime/lucy-runtime-mode.sh`; keep both in sync).
 *
 * `LUCY_RUNTIME_MODE` expands into the split flags the demo overlays used to
 * set, so a process entered without the container's PID 1 environment (e.g.
 * `docker exec … start-split-test-plane.ts stage-access-wal`) resolves the
 * same runtime as the supervisor tree. The mode only adds flags; `monolith`
 * refuses explicit split flags; an unset mode changes nothing.
 */

export const LUCY_RUNTIME_MODES = ["monolith", "split", "split-wal"] as const;
export type LucyRuntimeMode = (typeof LUCY_RUNTIME_MODES)[number];

export const SPLIT_RUNTIME_FLAGS = [
  "LUCY_SPLIT_READONLY_TEST", "LUCY_SPLIT_RUNTIME", "LUCY_SPLIT_WAL_READONLY_TEST", "LUCY_SPLIT_WAL_WRITE_TEST"
] as const;

const EXPANSION: Record<LucyRuntimeMode, readonly (typeof SPLIT_RUNTIME_FLAGS)[number][]> = {
  monolith: [],
  split: ["LUCY_SPLIT_READONLY_TEST", "LUCY_SPLIT_RUNTIME"],
  "split-wal": SPLIT_RUNTIME_FLAGS
};

export class RuntimeModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeModeError";
  }
}

/** Expands `LUCY_RUNTIME_MODE` into `env` in place; returns the normalized mode, or `null` when unset. */
export function applyLucyRuntimeMode(env: NodeJS.ProcessEnv = process.env): LucyRuntimeMode | null {
  const mode = (env.LUCY_RUNTIME_MODE ?? "").toLowerCase().replace(/\s/g, "");
  if (mode === "") return null;
  if (!(LUCY_RUNTIME_MODES as readonly string[]).includes(mode)) {
    throw new RuntimeModeError(`unsupported LUCY_RUNTIME_MODE=${env.LUCY_RUNTIME_MODE}; expected monolith, split or split-wal`);
  }
  const runtimeMode = mode as LucyRuntimeMode;
  if (runtimeMode === "monolith") {
    const conflict = SPLIT_RUNTIME_FLAGS.find((flag) => env[flag] === "1");
    if (conflict) throw new RuntimeModeError(`LUCY_RUNTIME_MODE=monolith conflicts with ${conflict}=1`);
  }
  for (const flag of EXPANSION[runtimeMode]) env[flag] = "1";
  return runtimeMode;
}
