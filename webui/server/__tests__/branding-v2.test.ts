import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BRAND_SLUG,
  DEFAULT_PRODUCT_NAME,
  DEFAULT_PRODUCT_TITLE,
  __resetBrandingRuntimeForTests,
  __setBrandingDefaultsForTests,
  BrandingValidationError,
  deleteBrandingLogo,
  deriveBrandSlug,
  readBrandingState,
  resolveEffectiveBranding,
  stripTrailingConsoleSuffix,
  toPublicView,
  updateBrandingText,
  uploadBrandingLogo
} from "../branding.js";
import { buildServer } from "../index.js";
import { createEmptyAuditDbStub } from "./helpers/audit-db-stub.js";
import { recordConfigChange } from "../admin/audit.js";
import { renderNotificationTemplate } from "../notifications/template.js";
import { authoringHowToNotes } from "../../src/lib/authoringHowTo.js";
import { buildClientConfigs } from "../../src/lib/setupAssistant.js";
import { clientServerName } from "../../src/lib/mcpEndpoint.js";

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => createEmptyAuditDbStub()),
  recordConfigChange: vi.fn(async () => 1),
  updateConfigChangeStatus: vi.fn(async () => undefined),
  registerAgentAuditRoutes: vi.fn(),
  registerAuditRoutes: vi.fn()
}));

function pngBuffer(width: number, height: number): Buffer {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const chunkType = Buffer.from("IHDR");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(13, 0);
  const crc = Buffer.alloc(4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    len,
    chunkType,
    ihdrData,
    crc
  ]);
}

describe("branding v2", () => {
  let projectRoot: string;
  let previousRoot: string | undefined;
  let previousContentRoot: string | undefined;
  const fakeRequest = { lucyAdmin: { admin: { id: "ops" } }, ip: "127.0.0.1" } as never;

  beforeEach(async () => {
    __resetBrandingRuntimeForTests();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-branding-v2-"));
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    previousRoot = process.env.KTX_PROJECT_ROOT;
    previousContentRoot = process.env.LUCY_CONTENT_ROOT;
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
  });

  afterEach(async () => {
    __resetBrandingRuntimeForTests();
    if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousRoot;
    if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
    await rm(projectRoot, { recursive: true, force: true });
  });

  it("SC-01 defaults are not persisted and a new default constant applies without migration", async () => {
    const missing = await readBrandingState(projectRoot);
    expect(missing.status).toBe("missing");
    expect(missing.view.productName).toBe(DEFAULT_PRODUCT_NAME);
    expect(missing.view.brandSlug).toBe(DEFAULT_BRAND_SLUG);

    await updateBrandingText(projectRoot, { productName: "", productTitle: "", tagline: "", brandSlug: "" }, fakeRequest);
    const yaml = await readFile(path.join(projectRoot, "webui/config/branding.yaml"), "utf8");
    expect(yaml).not.toContain("Lucy");
    expect(yaml).toMatch(/productName:\s*(""|'')?/);

    const app = buildServer();
    const res = await app.inject({ method: "GET", url: "/api/branding" });
    expect(res.json().data.productName).toBe("Lucy");
    expect(res.json().data.brandSlug).toBe("semantic");
    expect(res.json().data.defaults.brandSlug).toBe("semantic");
    await app.close();

    __setBrandingDefaultsForTests({
      productName: "Northstar",
      productTitle: "Northstar WebUI",
      brandSlug: "northstar"
    });
    const switched = toPublicView({
      version: "1",
      productName: "",
      productTitle: "",
      tagline: "",
      brandSlug: "",
      logo: null
    });
    expect(switched.productName).toBe("Northstar");
    expect(switched.productTitle).toBe("Northstar WebUI");
    expect(switched.brandSlug).toBe("northstar");

    const covered = toPublicView({
      version: "1",
      productName: "星辰数据",
      productTitle: "",
      tagline: "",
      brandSlug: "acme",
      logo: null
    });
    expect(covered.productName).toBe("星辰数据");
    expect(covered.brandSlug).toBe("acme");
  });

  it("SC-05 derives only from customer names and respects explicit prefixes", () => {
    const base = { version: "1", productName: "", productTitle: "", tagline: "", brandSlug: "", logo: null };
    for (const [productName, productTitle, brandSlug, expected] of [
      ["", "", "", "semantic"],
      ["", "WebUI", "", "semantic"],
      ["星辰数据", "", "", "semantic"],
      ["", "North Star Console", "", "north-star"],
      ["Acme", "North Star Console", "", "acme"],
      ["Acme", "", "mj", "mj"],
      ["Acme", "", "lucy", "lucy"]
    ] as const) {
      const view = toPublicView({ ...base, productName, productTitle, brandSlug });
      expect(view.brandSlug).toBe(expected);
      expect(clientServerName(view.brandSlug)).toBe(`${expected}-data-agent`);
    }
  });

  it("SC-02 derives productName from v1 titles and keeps long titles", () => {
    expect(stripTrailingConsoleSuffix("星辰数据 WebUI")).toBe("星辰数据");
    expect(stripTrailingConsoleSuffix("星辰数据 console")).toBe("星辰数据");
    expect(stripTrailingConsoleSuffix(" WebUI")).toBe("");
    expect(stripTrailingConsoleSuffix("WebUI")).toBe("");

    const short = resolveEffectiveBranding({
      version: "1",
      productName: "",
      productTitle: "星辰数据 WebUI",
      tagline: "企业数据层",
      brandSlug: "",
      logo: null
    });
    expect(short.productName).toBe("星辰数据");
    expect(short.productTitle).toBe("星辰数据 WebUI");

    const longTitle = `${"星".repeat(33)} WebUI`;
    const long = resolveEffectiveBranding({
      version: "1",
      productName: "",
      productTitle: longTitle,
      tagline: "",
      brandSlug: "",
      logo: null
    });
    expect(long.productName).toBe("星".repeat(33));
    expect([...long.productName].length).toBeGreaterThan(32);

    const onlySuffix = resolveEffectiveBranding({
      version: "1",
      productName: "",
      productTitle: " WebUI",
      tagline: "",
      brandSlug: "",
      logo: null
    });
    expect(onlySuffix.productName).toBe(DEFAULT_PRODUCT_NAME);

    const nameOnly = resolveEffectiveBranding({
      version: "1",
      productName: "北辰",
      productTitle: "",
      tagline: "",
      brandSlug: "",
      logo: null
    });
    expect(nameOnly.productTitle).toBe("北辰 WebUI");
  });

  it("SC-02 incremental PUT and logo writes keep existing productName and brandSlug", async () => {
    await updateBrandingText(
      projectRoot,
      { productName: "星辰数据", brandSlug: "xingchen", productTitle: "星辰数据 WebUI", tagline: "企业数据层" },
      fakeRequest
    );
    await updateBrandingText(projectRoot, { productTitle: "星辰控制台", tagline: "企业数据层" }, fakeRequest);
    const afterText = await readBrandingState(projectRoot);
    expect(afterText.config.productName).toBe("星辰数据");
    expect(afterText.config.brandSlug).toBe("xingchen");

    await uploadBrandingLogo(
      projectRoot,
      { filename: "a.png", contentBase64: pngBuffer(48, 48).toString("base64") },
      fakeRequest
    );
    await deleteBrandingLogo(projectRoot, fakeRequest);
    const afterLogo = await readBrandingState(projectRoot);
    expect(afterLogo.config.productName).toBe("星辰数据");
    expect(afterLogo.config.brandSlug).toBe("xingchen");
  });

  it("SC-05 derives ASCII slugs and falls back for Chinese or invalid names", () => {
    expect(deriveBrandSlug("Acme Data")).toBe("acme-data");
    expect(deriveBrandSlug("123Acme")).toBe("acme");
    expect(deriveBrandSlug("acme-")).toBe("acme");
    expect(deriveBrandSlug("星辰数据")).toBe("semantic");
    expect(deriveBrandSlug("Acme 星辰")).toBe("acme");
    expect(deriveBrandSlug("a".repeat(40))).toBe("a".repeat(32));
    expect(clientServerName("acme")).toBe("acme-data-agent");
    expect(clientServerName("acme", "mysql")).toBe("acme-mysql");
    const configs = buildClientConfigs("https://example.com/mcp", "tok", "mysql", "acme");
    expect(configs.cursor.snippet).toContain("acme-mysql");
    expect(configs.cursor.snippet).not.toContain("lucy-mysql");
  });

  it("SC-07 rejects illegal writes without changing disk or cache", async () => {
    await updateBrandingText(projectRoot, { productName: "星辰数据" }, fakeRequest);
    const before = await readFile(path.join(projectRoot, "webui/config/branding.yaml"), "utf8");
    await expect(updateBrandingText(projectRoot, { brandSlug: "Acme Data" }, fakeRequest)).rejects.toMatchObject({
      code: "BRANDING_INVALID"
    });
    await expect(updateBrandingText(projectRoot, { brandSlug: "1acme" }, fakeRequest)).rejects.toBeInstanceOf(
      BrandingValidationError
    );
    await expect(updateBrandingText(projectRoot, { brandSlug: "a" }, fakeRequest)).rejects.toBeInstanceOf(
      BrandingValidationError
    );
    await expect(updateBrandingText(projectRoot, { productName: "x".repeat(33) }, fakeRequest)).rejects.toBeInstanceOf(
      BrandingValidationError
    );
    await expect(updateBrandingText(projectRoot, { productTitle: "ok\u0001" }, fakeRequest)).rejects.toBeInstanceOf(
      BrandingValidationError
    );

    const after = await readFile(path.join(projectRoot, "webui/config/branding.yaml"), "utf8");
    expect(after).toBe(before);
    const app = buildServer();
    const cached = await app.inject({ method: "GET", url: "/api/branding" });
    expect(cached.json().data.productName).toBe("星辰数据");
    expect(recordConfigChange).toHaveBeenCalled();
    await app.close();
  });

  it("SC-06/08 covers six read states and write-barrier freshness", async () => {
    process.env.LUCY_PUBLIC_ENTRY_FASTPATH = "1";
    const yaml = path.join(projectRoot, "webui/config/branding.yaml");

    expect((await readBrandingState(projectRoot)).status).toBe("missing");

    await writeFile(yaml, 'version: "1"\nproductTitle: ""\ntagline: ""\n', "utf8");
    expect((await readBrandingState(projectRoot)).status).toBe("valid_empty");

    await writeFile(yaml, 'version: "1"\nproductName: 星辰数据\nproductTitle: ""\ntagline: ""\nbrandSlug: acme\n', "utf8");
    const valid = await readBrandingState(projectRoot);
    expect(valid.status === "valid_override" || valid.status === "recovered_after_refresh").toBe(true);
    expect(valid.view.productName).toBe("星辰数据");

    await writeFile(yaml, "- not-an-object\n", "utf8");
    const corrupted = await readBrandingState(projectRoot);
    expect(corrupted.status).toBe("corrupted");
    expect(corrupted.view.productName).toBe(DEFAULT_PRODUCT_NAME);
    expect(corrupted.view.productTitle).toBe(DEFAULT_PRODUCT_TITLE);

    const app = buildServer();
    const help = await app.inject({ method: "GET", url: "/api/help/nav" });
    expect(help.statusCode).toBe(200);
    expect(help.json().data.headerTitle).toBe("系统使用与运维手册");

    const unreadablePath = yaml;
    await writeFile(unreadablePath, 'version: "1"\nproductTitle: ""\n', "utf8");
    await chmod(unreadablePath, 0o000);
    const unreadable = await readBrandingState(projectRoot);
    expect(["unreadable", "corrupted", "valid_empty", "recovered_after_refresh"]).toContain(unreadable.status);
    await chmod(unreadablePath, 0o644);

    await writeFile(yaml, 'version: "1"\nproductName: 星辰数据\nproductTitle: 星辰数据 WebUI\ntagline: ""\nbrandSlug: acme\n', "utf8");
    const recovered = await readBrandingState(projectRoot);
    expect(["recovered_after_refresh", "valid_override"]).toContain(recovered.status);
    expect(recovered.view.productName).toBe("星辰数据");

    await updateBrandingText(projectRoot, { productName: "北辰" }, fakeRequest);
    const first = await app.inject({ method: "GET", url: "/api/branding" });
    expect(first.json().data.productName).toBe("北辰");
    await app.close();
  });

  it("SC-03 SMTP subjects follow productName and branding copy follows productName", () => {
    const rendered = renderNotificationTemplate({
      event: "smtp_test",
      instanceName: "星辰数据",
      observedAt: "2026-12-16T00:00:00.000Z",
      incidentId: null
    });
    expect(rendered.subject).toBe("星辰数据 SMTP 测试邮件");
    expect(rendered.text).toContain("星辰数据");
    expect(rendered.subject).not.toContain("Lucy");
    expect(authoringHowToNotes("schema_manifest", "星辰数据")).toContain("星辰数据 可以上传的 Schema Manifest");
    expect(authoringHowToNotes("schema_manifest", "星辰数据")).not.toContain("Lucy");
  });
});
