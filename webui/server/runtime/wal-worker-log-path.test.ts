import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WAL_WORKER_LOG_PATH,
  resolveWalWorkerLogPath,
  WAL_WORKER_LOG_PATH_ENV
} from "./wal-worker-log-path.js";

describe("REQ-0174 wal-role-commit worker log path", () => {
  it("prefers LUCY_WAL_WORKER_LOG_PATH when explicitly provided", () => {
    const env = {
      [WAL_WORKER_LOG_PATH_ENV]: "/tmp/custom/wal.log",
      KTX_PROJECT_ROOT: "/tmp/project"
    } as NodeJS.ProcessEnv;
    expect(resolveWalWorkerLogPath(env)).toBe("/tmp/custom/wal.log");
  });

  it("derives <projectRoot>/.ktx-ui/wal-worker.log from KTX_PROJECT_ROOT", () => {
    const env = { KTX_PROJECT_ROOT: "/tmp/project" } as NodeJS.ProcessEnv;
    expect(resolveWalWorkerLogPath(env)).toBe(path.join("/tmp/project", ".ktx-ui", "wal-worker.log"));
  });

  it("keeps the legacy container path as the last-resort fallback", () => {
    expect(resolveWalWorkerLogPath({} as NodeJS.ProcessEnv)).toBe(DEFAULT_WAL_WORKER_LOG_PATH);
    expect(DEFAULT_WAL_WORKER_LOG_PATH).toBe("/data/lucy/.ktx-ui/wal-worker.log");
    // Blank overrides must not win.
    expect(
      resolveWalWorkerLogPath({
        [WAL_WORKER_LOG_PATH_ENV]: "   ",
        KTX_PROJECT_ROOT: "  "
      } as NodeJS.ProcessEnv)
    ).toBe(DEFAULT_WAL_WORKER_LOG_PATH);
  });
});
