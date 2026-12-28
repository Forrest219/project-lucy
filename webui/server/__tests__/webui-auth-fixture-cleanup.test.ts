import { access, mkdir, mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthFixture, runFixtureCleanup } from "./webui-auth-fixture";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rm: vi.fn(fs.rm) };
});

const { rm: realRm } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const remove = vi.mocked(rm);
const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  remove.mockReset().mockImplementation(realRm);
  for (const root of roots.splice(0)) await realRm(root, { recursive: true, force: true });
});

async function fixture() {
  const fx = await createAuthFixture({ secret: "env" });
  roots.push(fx.root);
  return fx;
}

describe("REQ-0337 session fixture teardown", () => {
  it("rescans the same temporary directory after a late file prevents rmdir", async () => {
    const neighbor = await mkdtemp(path.join(tmpdir(), "lucy-session-"));
    roots.push(neighbor);
    const fx = await fixture();
    remove.mockImplementationOnce(async (root, options) => {
      // Reproduce the last step of recursive rm with an entry missing from its listing.
      await realRm(root, options);
      await mkdir(fx.root);
      await writeFile(path.join(fx.root, "late"), "");
      await rmdir(fx.root);
    });
    await fx.restore();
    expect(remove.mock.calls.map(([root]) => root)).toEqual([fx.root, fx.root]);
    await expect(access(fx.root)).rejects.toMatchObject({ code: "ENOENT" });
    await access(neighbor);
  });

  it("bounds persistent ENOTEMPTY and preserves the final error and environment", async () => {
    const previous = process.env.KTX_PROJECT_ROOT;
    const fx = await fixture();
    const error = Object.assign(new Error("fixture still busy"), { code: "ENOTEMPTY" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    remove.mockRejectedValue(error);
    await expect(fx.restore()).rejects.toBe(error);
    expect(remove).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledWith("Session fixture root still non-empty after %d attempts", 3);
    expect(process.env.KTX_PROJECT_ROOT).toBe(previous);
  });

  it("propagates other errors immediately, even those retried by fs.rm maxRetries", async () => {
    const fx = await fixture();
    const error = Object.assign(new Error("denied"), { code: "EPERM" });
    remove.mockRejectedValue(error);
    await expect(fx.restore()).rejects.toBe(error);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("restores the environment and cleans up even when shutdown fails", async () => {
    const previous = process.env.KTX_PROJECT_ROOT;
    const fx = await fixture();
    const failure = new Error("stop failed");
    await expect(runFixtureCleanup(async () => { throw failure; }, fx.restore)).rejects.toBe(failure);
    expect(process.env.KTX_PROJECT_ROOT).toBe(previous);
    await expect(access(fx.root)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps shutdown and cleanup errors in order", async () => {
    const first = new Error("stop");
    const second = new Error("close");
    await expect(runFixtureCleanup(() => { throw first; }, () => { throw second; }))
      .rejects.toMatchObject({ errors: [first, second] });
  });
});
