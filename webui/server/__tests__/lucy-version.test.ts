import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertLucyProductVersion, resolveLucyVersion } from "../lucy-version";

const originalLucyVersion = process.env.LUCY_VERSION;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const tempDirs: string[] = [];

afterEach(async () => {
  if (originalLucyVersion === undefined) delete process.env.LUCY_VERSION;
  else process.env.LUCY_VERSION = originalLucyVersion;
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("Lucy product version resolver", () => {
  it("accepts numeric X.Y.Z and trims whitespace", () => {
    expect(assertLucyProductVersion(" 0.17.0\n", "test")).toBe("0.17.0");
  });

  it("rejects prefixed or malformed values", () => {
    expect(() => assertLucyProductVersion("v0.17.0", "test")).toThrow(/numeric X\.Y\.Z/);
    expect(() => assertLucyProductVersion("garbage", "test")).toThrow(/numeric X\.Y\.Z/);
  });

  it("prefers a valid LUCY_VERSION environment value on legacy images", () => {
    process.env.LUCY_VERSION = "9.8.7";
    expect(resolveLucyVersion({ buildDir: path.join(os.tmpdir(), "lucy-no-such-build-dir") })).toBe("9.8.7");
  });

  it("rejects an invalid LUCY_VERSION instead of reporting it in health on legacy images", () => {
    process.env.LUCY_VERSION = "garbage";
    expect(() => resolveLucyVersion({ buildDir: path.join(os.tmpdir(), "lucy-no-such-build-dir") })).toThrow(
      /LUCY_VERSION must use numeric X\.Y\.Z/
    );
  });

  it("prefers the authoritative VERSION over a conflicting environment value", async () => {
    const buildDir = await mkdtemp(path.join(os.tmpdir(), "lucy-version-dir-"));
    tempDirs.push(buildDir);
    await writeFile(path.join(buildDir, "VERSION"), "0.45.0\n", "utf8");
    await writeFile(path.join(buildDir, "BUILD_REVISION"), `${SHA}\n`, "utf8");
    await writeFile(
      path.join(buildDir, "BUILD_INFO.json"),
      JSON.stringify({
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false
      }),
      "utf8"
    );
    expect(resolveLucyVersion({ buildDir, env: { LUCY_VERSION: "9.9.9" } })).toBe("0.45.0");
    expect(resolveLucyVersion({ buildDir, env: { LUCY_VERSION: "garbage" } })).toBe("0.45.0");
  });
});
