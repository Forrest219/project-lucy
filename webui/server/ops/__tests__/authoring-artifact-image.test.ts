import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  manifestJson: "",
  imageVersion: "0.46.1",
  imageVersionReadError: false,
  versionReads: [] as string[],
  appVersionReads: [] as string[]
}));

vi.mock("node:url", () => ({
  fileURLToPath: () => "/app/webui/server/ops/authoring-artifact.js"
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: async (file: unknown, encoding?: unknown) => {
      const target = String(file);
      if (target === "/usr/share/lucy/authoring/20261229.8/manifest.json") {
        return hoisted.manifestJson;
      }
      if (target === "/usr/share/lucy/build/VERSION") {
        hoisted.versionReads.push(target);
        if (hoisted.imageVersionReadError) throw new Error("EACCES");
        return hoisted.imageVersion;
      }
      if (target === "/app/VERSION") {
        hoisted.appVersionReads.push(target);
        return "0.46.1\n";
      }
      return actual.readFile(file as never, encoding as never);
    }
  };
});

import {
  assertAuthorManifest,
  loadAuthorManifest,
  verifiedAuthorManifest
} from "../authoring-artifact.js";

beforeAll(async () => {
  const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");
  const manifestPath = new URL(
    "../../../../deploy/authoring/20261229.8/manifest.json",
    import.meta.url
  );
  hoisted.manifestJson = actualFs.readFileSync(manifestPath, "utf8");
});

beforeEach(() => {
  hoisted.imageVersion = "0.46.1";
  hoisted.imageVersionReadError = false;
  hoisted.versionReads = [];
  hoisted.appVersionReads = [];
});

describe("REQ-0375 v0.5 image artifact version authority", () => {
  it.each(["0.46.0", "0.46.1"])("trusts /usr/share/lucy/build/VERSION at %s", async (version) => {
    hoisted.imageVersion = version;
    expect(await loadAuthorManifest()).toMatchObject({ source_revision: "20261229.8" });
    await expect(assertAuthorManifest()).resolves.toBeUndefined();
    expect(await verifiedAuthorManifest(JSON.parse(hoisted.manifestJson))).toBeTruthy();
    expect(hoisted.versionReads.length).toBeGreaterThan(0);
    expect(hoisted.versionReads.every((path) => path === "/usr/share/lucy/build/VERSION")).toBe(true);
    expect(hoisted.appVersionReads).toEqual([]);
  });

  it.each(["0.45.1", "0.47.0"])("rejects %s without falling back to /app/VERSION or env", async (version) => {
    hoisted.imageVersion = version + "\n";
    const previous = process.env.LUCY_VERSION;
    process.env.LUCY_VERSION = "0.46.1";
    try {
      expect(await loadAuthorManifest()).toBeUndefined();
      await expect(assertAuthorManifest()).rejects.toThrow("ops_authoring_unavailable");
      expect(await verifiedAuthorManifest(JSON.parse(hoisted.manifestJson))).toBeUndefined();
      expect(hoisted.appVersionReads).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.LUCY_VERSION;
      else process.env.LUCY_VERSION = previous;
    }
  });

  it("fails closed when the image VERSION file is missing or invalid", async () => {
    hoisted.imageVersionReadError = true;
    expect(await loadAuthorManifest()).toBeUndefined();
    await expect(assertAuthorManifest()).rejects.toThrow("ops_authoring_unavailable");
    hoisted.imageVersionReadError = false;
    hoisted.imageVersion = "0.46\n";
    expect(await loadAuthorManifest()).toBeUndefined();
    await expect(assertAuthorManifest()).rejects.toThrow("ops_authoring_unavailable");
    hoisted.imageVersion = "0.47.0\n";
    expect(await loadAuthorManifest()).toBeUndefined();
    await expect(assertAuthorManifest()).rejects.toThrow("ops_authoring_unavailable");
  });
});
