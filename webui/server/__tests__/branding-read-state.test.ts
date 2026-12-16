import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadBrandingConfigCached, readBrandingState } from "../branding.js";

let projectRoot = "";
let previousRoot: string | undefined;
let previousContent: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContent = process.env.LUCY_CONTENT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "branding-state-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContent;
  await rm(projectRoot, { recursive: true, force: true });
});

function brandingPath(): string {
  return path.join(projectRoot, "webui", "config", "branding.yaml");
}

describe("readBrandingState 6-state contract", () => {
  it("classifies missing, valid_empty, valid_override, corrupted and recovers after refresh", async () => {
    expect((await readBrandingState(projectRoot)).kind).toBe("missing");

    await writeFile(brandingPath(), "productTitle: \"\"\ntagline: \"\"\n", "utf8");
    expect((await readBrandingState(projectRoot)).kind).toBe("valid_empty");

    await writeFile(brandingPath(), "productTitle: 星辰数据\n", "utf8");
    const override = await readBrandingState(projectRoot);
    expect(override.kind).toBe("valid_override");
    expect(override.config.productTitle).toBe("星辰数据");

    await writeFile(brandingPath(), "productTitle: [broken\n", "utf8");
    expect((await readBrandingState(projectRoot)).kind).toBe("corrupted");

    await writeFile(brandingPath(), "productTitle: 星辰数据\n", "utf8");
    expect((await readBrandingState(projectRoot)).kind).toBe("valid_override");
  });

  it("treats a directory at branding.yaml as unreadable", async () => {
    await mkdir(brandingPath(), { recursive: true });
    expect((await readBrandingState(projectRoot)).kind).toBe("unreadable");
  });

  it("accepts numeric version in branding.yaml without misclassifying as corrupted", async () => {
    await writeFile(brandingPath(), "version: 1\nproductTitle: 星辰数据\n", "utf8");
    const state = await readBrandingState(projectRoot);
    expect(state.kind).toBe("valid_override");
    expect(state.config.productTitle).toBe("星辰数据");
  });

  it("loadBrandingConfigCached drops stale brand when branding.yaml becomes unreadable (chmod 000) and recovers on restore", async () => {
    await writeFile(brandingPath(), "productTitle: 星河数据门户\n", "utf8");
    const warm = await loadBrandingConfigCached(projectRoot);
    expect(warm.productTitle).toBe("星河数据门户");

    await chmod(brandingPath(), 0o000);
    try {
      const unreadable = await loadBrandingConfigCached(projectRoot);
      expect(unreadable.productTitle).toBe("");
    } finally {
      await chmod(brandingPath(), 0o644);
    }

    const recovered = await loadBrandingConfigCached(projectRoot);
    expect(recovered.productTitle).toBe("星河数据门户");
  });
});
