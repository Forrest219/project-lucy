import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import contractInput from "./fixtures/api-source-daily.json";
import { validateContract } from "../modules/api-sources/contract.js";
import { refreshTargets, targetDigest } from "../modules/api-sources/targets.js";

const watchState = vi.hoisted(() => ({
  hooks: [] as Array<{ file: string; trigger: () => void }>
}));

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    watch: vi.fn((file: string, _options: unknown, listener?: () => void) => {
      const callbacks: Array<() => void> = listener ? [listener] : [];
      const watcher = {
        on(event: string, callback: () => void) {
          if (event === "error") callbacks.push(callback);
          return watcher;
        },
        close: vi.fn()
      };
      watchState.hooks.push({ file, trigger: () => callbacks.forEach(callback => callback()) });
      return watcher;
    })
  };
});

describe("API target refresh", () => {
  const contract = validateContract(contractInput);
  let dir: string;
  let targetFile: string;

  const policy = (version: string) => ({
    sales: {
      base_url: "https://service.invalid",
      allowed_cidrs: ["10.0.0.0/8"],
      credential_file: join(dir, "credential"),
      credential_version: version,
      principal: "sales",
      policy_version: "1",
      operations: [{
        contract,
        scopes: ["华东"],
        isolation_evidence: "pre-filtered",
        read_only: true,
        pre_filter: true
      }]
    }
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "api-source-target-refresh-"));
    targetFile = join(dir, "targets.json");
    writeFileSync(join(dir, "credential"), "synthetic");
    writeFileSync(targetFile, JSON.stringify(policy("1")));
    vi.stubEnv("LUCY_API_SOURCES_ENABLED", "1");
    vi.stubEnv("LUCY_API_TARGETS_FILE", targetFile);
    watchState.hooks = [];
  });

  afterEach(async () => {
    vi.stubEnv("LUCY_API_SOURCES_ENABLED", "0");
    await refreshTargets();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("reloads rather than clearing the snapshot when a target event lands during refresh", async () => {
    await refreshTargets();
    const first = targetDigest(contract);

    writeFileSync(targetFile, JSON.stringify(policy("2")));
    const pending = refreshTargets();
    for (const hook of [...watchState.hooks]) hook.trigger();
    await pending;
    expect(() => targetDigest(contract)).not.toThrow();
    const second = targetDigest(contract);
    expect(second).not.toBe(first);

    for (const hook of [...watchState.hooks]) hook.trigger();
    expect(() => targetDigest(contract)).not.toThrow();
    await refreshTargets();
    expect(targetDigest(contract)).toBe(second);
  });

  it("retries a transient invalid target read while a change is settling", async () => {
    await refreshTargets();
    const first = targetDigest(contract);
    writeFileSync(targetFile, "{");
    const pending = refreshTargets();
    await new Promise(resolve => setTimeout(resolve, 10));
    writeFileSync(targetFile, JSON.stringify(policy("2")));
    await pending;
    expect(() => targetDigest(contract)).not.toThrow();
    expect(targetDigest(contract)).not.toBe(first);
  });
});
