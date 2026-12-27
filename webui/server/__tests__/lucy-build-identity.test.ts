import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertLucyProductVersion,
  resolveLucyIdentity,
  resolveLucyProductVersion,
  toPublicLucyIdentity,
  type LucyIdentityOptions
} from "../lucy-version";
import { resolveLucyVersion } from "../lucy-version";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98";

type Fixture = {
  version?: string | null;
  revision?: string | null;
  info?: string | null;
  infoObject?: Record<string, unknown> | null;
};

async function makeBuildDir(fixture: Fixture): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-build-identity-"));
  directories.push(dir);
  if (fixture.version !== null) {
    await writeFile(path.join(dir, "VERSION"), fixture.version ?? "0.45.0\n", "utf8");
  }
  if (fixture.revision !== null) {
    await writeFile(path.join(dir, "BUILD_REVISION"), fixture.revision ?? `${SHA}\n`, "utf8");
  }
  if (fixture.info === null || fixture.infoObject === null) {
    // explicitly omitted
  } else if (typeof fixture.info === "string") {
    await writeFile(path.join(dir, "BUILD_INFO.json"), fixture.info, "utf8");
  } else {
    const body = JSON.stringify(
      fixture.infoObject ?? {
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false
      }
    );
    await writeFile(path.join(dir, "BUILD_INFO.json"), body, "utf8");
  }
  return dir;
}

const directories: string[] = [];

afterEach(async () => {
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function previewOptions(buildDir: string, overrides: LucyIdentityOptions = {}): LucyIdentityOptions {
  return {
    buildDir,
    env: { LUCY_BUNDLED_KTX_VERSION: "0.16.0" },
    ...overrides
  };
}

describe("authoritative build identity (/usr/share/lucy/build)", () => {
  it("reads all three regular files and projects the frozen preview identity", () => {
    return makeBuildDir({}).then((buildDir) => {
      const warn = vi.fn();
      const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
      expect(identity).toEqual({
        productVersion: "0.45.0",
        lucyVersion: "0.45.0",
        gitSha: SHA,
        gitDirty: false,
        bundledKtxVersion: "0.16.0",
        releaseChannel: "preview",
        candidateVersion: null,
        displayVersion: "0.45.0 Preview"
      });
      expect(warn).not.toHaveBeenCalled();
      expect(Object.isFrozen(identity)).toBe(true);
      expect(Object.keys(toPublicLucyIdentity(identity)).sort()).toEqual(
        [
          "bundledKtxVersion",
          "candidateVersion",
          "displayVersion",
          "gitDirty",
          "gitSha",
          "lucyVersion",
          "productVersion",
          "releaseChannel"
        ].sort()
      );
    });
  });

  it("keeps dirty flags from BUILD_REVISION when consistent with BUILD_INFO", async () => {
    const buildDir = await makeBuildDir({
      revision: `${SHA}-dirty\n`,
      infoObject: {
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: true
      }
    });
    const identity = resolveLucyIdentity(previewOptions(buildDir));
    expect(identity.gitSha).toBe(SHA);
    expect(identity.gitDirty).toBe(true);
    expect(identity.releaseChannel).toBe("preview");
  });

  it("supports a controlled unknown build with a numeric displayVersion and no warning", async () => {
    const buildDir = await makeBuildDir({
      infoObject: {
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "unknown",
        gitSha: SHA,
        gitDirty: false
      }
    });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.45.0");
    expect(identity.candidateVersion).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the build record number when VERSION is missing, downgrading stage to unknown", async () => {
    const buildDir = await makeBuildDir({ version: null });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.lucyVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.45.0");
    expect(identity.gitSha).toBe(SHA);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0] ?? "");
    expect(message).toContain("version_missing");
    expect(message).not.toContain(buildDir);
    expect(message).not.toContain("0.45.0");
  });

  it("recovers a valid build record number when VERSION is illegal and never shows Preview", async () => {
    const buildDir = await makeBuildDir({ version: "v0.45.0\n" });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.45.0");
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("version_invalid");
  });

  it("degrades stage to unknown when BUILD_INFO.json is missing but keeps independent revision", async () => {
    const buildDir = await makeBuildDir({ info: null });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.gitSha).toBe(SHA);
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("build_info_missing");
  });

  it.each([
    ["unknown schema version", { schemaVersion: 2 }],
    ["unknown release channel", { releaseChannel: "stable" }],
    ["invalid record product version", { productVersion: "0.45" }],
    ["invalid record git sha", { gitSha: "unknown" }],
    ["non-boolean gitDirty", { gitDirty: "false" }],
    ["an extra field", { extra: true }]
  ])("treats BUILD_INFO.json with %s as invalid and hides Preview", async (_label, patch) => {
    const buildDir = await makeBuildDir({
      infoObject: {
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false,
        ...patch
      }
    });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.45.0");
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("build_info_invalid");
  });

  it("rejects malformed BUILD_INFO.json and non-object JSON", async () => {
    for (const raw of ["{not-json", "[]", '"0.45.0"', "null"]) {
      const buildDir = await makeBuildDir({ info: raw });
      const warn = vi.fn();
      const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
      expect(identity.productVersion).toBe("0.45.0");
      expect(identity.releaseChannel).toBe("unknown");
      expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("build_info_invalid");
    }
  });

  it("keeps the authoritative VERSION number on a version conflict and downgrades stage", async () => {
    const buildDir = await makeBuildDir({
      version: "0.45.0\n",
      infoObject: {
        schemaVersion: 1,
        productVersion: "0.46.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false
      }
    });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.45.0");
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("version_conflict");
  });

  it("hides the commit when BUILD_REVISION disagrees with BUILD_INFO", async () => {
    const buildDir = await makeBuildDir({
      revision: `${SHA}-dirty\n`,
      infoObject: {
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false
      }
    });
    const warn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
    expect(identity.gitSha).toBe("unknown");
    expect(identity.gitDirty).toBe(false);
    expect(identity.releaseChannel).toBe("unknown");
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("revision_conflict");
  });

  it("hides the commit when BUILD_REVISION is missing, illegal or unknown", async () => {
    for (const revision of [null, "not-a-sha\n", "unknown\n"]) {
      const buildDir = await makeBuildDir({ revision });
      const warn = vi.fn();
      const identity = resolveLucyIdentity(previewOptions(buildDir, { warn }));
      expect(identity.productVersion).toBe("0.45.0");
      expect(identity.gitSha).toBe("unknown");
      expect(identity.gitDirty).toBe(false);
      expect(identity.releaseChannel).toBe("unknown");
      const message = String(warn.mock.calls[0]?.[0] ?? "");
      expect(message).toMatch(/revision_(missing|invalid)/);
    }
  });

  it("refuses to start when neither authoritative number is trustworthy", async () => {
    const buildDir = await makeBuildDir({ version: "garbage\n", infoObject: null });
    expect(() => resolveLucyIdentity(previewOptions(buildDir))).toThrow(/no valid product version/);
    expect(() => resolveLucyProductVersion({ buildDir, env: {} })).toThrow(/no valid product version/);
    expect(() => resolveLucyVersion({ buildDir, env: {} })).toThrow(/no valid product version/);
  });

  it("warns without relabelling when environment variables conflict with the valid record", async () => {
    const buildDir = await makeBuildDir({});
    const warn = vi.fn();
    const identity = resolveLucyIdentity(
      previewOptions(buildDir, {
        warn,
        env: {
          LUCY_BUNDLED_KTX_VERSION: "0.16.0",
          LUCY_VERSION: "9.9.9",
          LUCY_RELEASE_CHANNEL: "unknown"
        }
      })
    );
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.lucyVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("preview");
    expect(identity.displayVersion).toBe("0.45.0 Preview");
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0] ?? "");
    expect(message).toContain("env_product_version_conflict");
    expect(message).toContain("env_release_channel_conflict");
    expect(message).not.toContain("9.9.9");
    expect(message).not.toContain(buildDir);
  });

  it("ignores an invalid LUCY_VERSION in authoritative mode instead of failing startup", async () => {
    const buildDir = await makeBuildDir({});
    const warn = vi.fn();
    const identity = resolveLucyIdentity(
      previewOptions(buildDir, { warn, env: { LUCY_VERSION: "garbage" } })
    );
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("preview");
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("env_product_version_conflict");
  });

  it("never follows a symlinked authoritative directory or symlinked files", async () => {
    const realDir = await makeBuildDir({});
    const linkRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-build-link-"));
    directories.push(linkRoot);
    const linkDir = path.join(linkRoot, "build");
    await symlink(realDir, linkDir);
    const legacyStamp = path.join(linkRoot, "BUILD_REVISION");
    await writeFile(legacyStamp, `${OTHER_SHA}\n`, "utf8");

    const warn = vi.fn();
    const shadowed = resolveLucyIdentity({
      buildDir: linkDir,
      legacyStampPath: legacyStamp,
      env: { LUCY_VERSION: "0.30.0" },
      warn
    });
    expect(shadowed.productVersion).toBe("0.30.0");
    expect(shadowed.releaseChannel).toBe("unknown");
    expect(shadowed.gitSha).toBe(OTHER_SHA);
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("build_dir_shadowed");

    const fileDir = await mkdtemp(path.join(os.tmpdir(), "lucy-build-filelink-"));
    directories.push(fileDir);
    await writeFile(path.join(fileDir, "VERSION"), "0.45.0\n", "utf8");
    await writeFile(path.join(fileDir, "BUILD_REVISION"), `${SHA}\n`, "utf8");
    const outsideInfo = path.join(fileDir, "outside-info.json");
    await writeFile(
      outsideInfo,
      JSON.stringify({
        schemaVersion: 1,
        productVersion: "0.45.0",
        releaseChannel: "preview",
        gitSha: SHA,
        gitDirty: false
      }),
      "utf8"
    );
    await symlink(outsideInfo, path.join(fileDir, "BUILD_INFO.json"));
    const fileWarn = vi.fn();
    const identity = resolveLucyIdentity(previewOptions(fileDir, { warn: fileWarn }));
    expect(identity.productVersion).toBe("0.45.0");
    expect(identity.releaseChannel).toBe("unknown");
    expect(String(fileWarn.mock.calls[0]?.[0] ?? "")).toContain("build_info_missing");
  });
});

describe("legacy fallback when the authoritative directory is absent", () => {
  it("keeps legacy VERSION/revision resolution with releaseChannel unknown", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-legacy-root-"));
    directories.push(root);
    const stamp = path.join(root, "BUILD_REVISION");
    await writeFile(stamp, `${OTHER_SHA}-dirty\n`, "utf8");
    const warn = vi.fn();
    const identity = resolveLucyIdentity({
      buildDir: path.join(root, "missing-build-dir"),
      legacyStampPath: stamp,
      env: { LUCY_VERSION: "0.30.0", LUCY_BUNDLED_KTX_VERSION: "0.16.0" },
      warn
    });
    expect(identity).toEqual({
      productVersion: "0.30.0",
      lucyVersion: "0.30.0",
      gitSha: OTHER_SHA,
      gitDirty: true,
      bundledKtxVersion: "0.16.0",
      releaseChannel: "unknown",
      candidateVersion: null,
      displayVersion: "0.30.0"
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not let LUCY_RELEASE_CHANNEL=preview upgrade a legacy image", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "lucy-legacy-env-"));
    directories.push(root);
    const stamp = path.join(root, "BUILD_REVISION");
    await writeFile(stamp, `${OTHER_SHA}\n`, "utf8");
    const warn = vi.fn();
    const identity = resolveLucyIdentity({
      buildDir: path.join(root, "missing-build-dir"),
      legacyStampPath: stamp,
      env: { LUCY_VERSION: "0.30.0", LUCY_RELEASE_CHANNEL: "preview" },
      warn
    });
    expect(identity.releaseChannel).toBe("unknown");
    expect(identity.displayVersion).toBe("0.30.0");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0] ?? "")).toContain("env_release_channel_ignored");
  });

  it("keeps the legacy VERSION env validation error unchanged", () => {
    expect(() => resolveLucyVersion({ buildDir: "/nonexistent-lucy-build-dir", env: { LUCY_VERSION: "garbage" } })).toThrow(
      /LUCY_VERSION must use numeric X\.Y\.Z/
    );
    expect(assertLucyProductVersion(" 0.17.0\n", "test")).toBe("0.17.0");
  });
});
