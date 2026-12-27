// REQ-0151 v1.5 方案 a — enrichment 快照缓存：mtime 检活命中、外部改盘可见、写路径显式失效。
// 合成夹具：临时 skills／wiki 目录，通过 mock loadContentPaths 指向。
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dirs = vi.hoisted(() => ({ skillsDir: "", wikiDir: "" }));

vi.mock("../paths.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../paths.js")>()),
  loadContentPaths: async () => ({ skills: dirs.skillsDir, wiki: dirs.wikiDir })
}));

import { invalidateEnrichmentSnapshot, loadEnrichmentSnapshot } from "../proxy/context-inventory.js";

async function writeSkill(name: string, roles: string[]): Promise<string> {
  const domainDir = path.join(dirs.skillsDir, "demo");
  await mkdir(domainDir, { recursive: true });
  const filePath = path.join(domainDir, `${name}.md`);
  await writeFile(filePath, `---\nname: ${name}\ntitle: ${name}\nroles_allowed: [${roles.join(", ")}]\n---\n\nbody\n`);
  return filePath;
}

async function writeWikiPage(key: string, roles: string[]): Promise<string> {
  const pageDir = path.join(dirs.wikiDir, path.posix.dirname(key));
  await mkdir(pageDir, { recursive: true });
  const filePath = path.join(dirs.wikiDir, key);
  await writeFile(filePath, `---\nallowed_roles: [${roles.join(", ")}]\n---\n\n# page\n`);
  return filePath;
}

beforeEach(async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-enrich-"));
  dirs.skillsDir = path.join(root, "skills");
  dirs.wikiDir = path.join(root, "wiki");
  await mkdir(dirs.skillsDir, { recursive: true });
  await mkdir(dirs.wikiDir, { recursive: true });
  invalidateEnrichmentSnapshot();
});

afterEach(async () => {
  invalidateEnrichmentSnapshot();
  await rm(path.dirname(dirs.skillsDir), { recursive: true, force: true });
});

describe("enrichment snapshot cache (REQ-0151 v1.5 方案 a)", () => {
  it("签名未变时命中缓存（同一对象复用，不重扫）", async () => {
    await writeSkill("alpha", ["r1"]);
    const first = await loadEnrichmentSnapshot();
    const second = await loadEnrichmentSnapshot();
    expect(second).toBe(first);
    expect(second.skills.map(s => s.name)).toContain("alpha");
    expect(second.entries.some(e => e.kind === "skill" && e.id.includes("alpha"))).toBe(true);
  });

  it("外部改盘（mtime 变化）后下一次请求可见新对象", async () => {
    await writeSkill("alpha", ["r1"]);
    await loadEnrichmentSnapshot();
    await writeSkill("beta", ["r2"]);
    const next = await loadEnrichmentSnapshot();
    expect(next.skills.map(s => s.name)).toContain("beta");
    expect(next.entries.some(e => e.kind === "skill" && e.id.includes("beta"))).toBe(true);
  });

  it("写路径显式失效后强制重建并反映新内容", async () => {
    const page = await writeWikiPage("global/g.md", ["r1"]);
    const first = await loadEnrichmentSnapshot();
    const oldEntry = first.entries.find(e => e.kind === "wiki" && e.id === "global/g.md");
    // 内容变更（mtime 粒度撞车场景由 invalidateEnrichmentSnapshot 兜底，见模块注释）。
    await writeFile(page, `---\nallowed_roles: [r2]\n---\n\n# page\n`);
    invalidateEnrichmentSnapshot();
    const rebuilt = await loadEnrichmentSnapshot();
    expect(rebuilt).not.toBe(first);
    const entry = rebuilt.entries.find(e => e.kind === "wiki" && e.id === "global/g.md");
    expect(entry?.fileVersion).not.toBe(oldEntry?.fileVersion);
    expect(entry?.acl.state).toBe("roles");
    expect((entry?.acl as { roles: string[] }).roles).toEqual(["r2"]);
  });

  it("重建期间写失效不发布 stale 快照（代际校验，CR MAJOR-1）", async () => {
    await writeSkill("alpha", ["r1"]);
    const pending = loadEnrichmentSnapshot(); // 重建已启动（代际 g0）
    invalidateEnrichmentSnapshot(); // 在途失效 → 代际 g1
    const abandoned = await pending; // 重建完成但不发布
    const next = await loadEnrichmentSnapshot(); // 新代际重算签名并重建
    expect(next).not.toBe(abandoned);
    expect(await loadEnrichmentSnapshot()).toBe(next); // 随后命中缓存
  });
});
