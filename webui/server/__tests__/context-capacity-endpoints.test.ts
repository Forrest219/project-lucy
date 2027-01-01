import Fastify, { type FastifyRequest } from "fastify";
import { chmod, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerSkillsRoutes } from "../admin/skills.js";
import { buildServer } from "../index.js";
import { invalidateSkillsCache } from "../skills/loader.js";
import { previewWikiUpload } from "../wiki.js";

function makeCapacityConfig(overrides: Record<string, unknown> = {}) {
  return {
    configVersion: "v1-endpoint-test",
    reportId: "rpt-ep-1",
    matrixId: "req0374-local-3combo-v1",
    measuredAt: "2027-01-01T00:00:00.000Z",
    estimatorDivisor: 3,
    recommendTokens: 120,
    decidedBy: ["claude-deepseek:wiki"],
    binding: "recall",
    staleAfterDays: 90,
    ...overrides
  };
}

describe("REQ-0374 SC-05/06/07/08: Server preview & save capacity symmetry", () => {
  let projectRoot: string;
  let cfgPath: string;
  let prevRoot: string | undefined;
  let prevContentRoot: string | undefined;
  let prevCapCfg: string | undefined;
  let prevPath: string | undefined;
  let prevWebuiAuth: string | undefined;
  let prevDeployMode: string | undefined;

  beforeEach(async () => {
    prevRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    prevCapCfg = process.env.LUCY_CONTEXT_CAPACITY_CONFIG;
    prevPath = process.env.PATH;
    prevWebuiAuth = process.env.LUCY_WEBUI_AUTH;
    prevDeployMode = process.env.LUCY_DEPLOYMENT_MODE;

    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-cap-ep-"));
    cfgPath = path.join(projectRoot, "context-capacity.json");
    const fakeBinDir = path.join(projectRoot, "bin");
    await mkdir(fakeBinDir, { recursive: true });
    const fakeKtx = path.join(fakeBinDir, "ktx");
    await writeFile(fakeKtx, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(fakeKtx, 0o755);
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_CONTEXT_CAPACITY_CONFIG = cfgPath;
    process.env.LUCY_WEBUI_AUTH = "off";
    process.env.LUCY_DEPLOYMENT_MODE = "development";
    process.env.PATH = `${fakeBinDir}:${prevPath ?? ""}`;

    await mkdir(path.join(projectRoot, "skills", "domains", "superstore"), { recursive: true });
    await mkdir(path.join(projectRoot, "wiki", "global"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      "connections:\n  demo-mysql:\n    type: mysql\n    schemas:\n      - sales\n"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      "roles:\n  lucy_admin:\n    description: test\n    allow:\n      connections: ['*']\n      tools: [wiki_get, skill_get]\nagents: []\n"
    );
    await writeFile(
      path.join(projectRoot, "semantic-layer", "demo-mysql", "_schema", "sales.yaml"),
      "schema: sales\ntables:\n  orders:\n    description: Order table\n    columns:\n      - name: id\n        type: INT\n"
    );
    await writeFile(cfgPath, JSON.stringify(makeCapacityConfig()), "utf8");
    invalidateSkillsCache();
  });

  afterEach(async () => {
    if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevRoot;
    if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
    if (prevCapCfg === undefined) delete process.env.LUCY_CONTEXT_CAPACITY_CONFIG;
    else process.env.LUCY_CONTEXT_CAPACITY_CONFIG = prevCapCfg;
    if (prevPath === undefined) delete process.env.PATH;
    else process.env.PATH = prevPath;
    if (prevWebuiAuth === undefined) delete process.env.LUCY_WEBUI_AUTH;
    else process.env.LUCY_WEBUI_AUTH = prevWebuiAuth;
    if (prevDeployMode === undefined) delete process.env.LUCY_DEPLOYMENT_MODE;
    else process.env.LUCY_DEPLOYMENT_MODE = prevDeployMode;
    invalidateSkillsCache();
    await rm(projectRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("SC-05 & SC-08: Skill 4 endpoints return identical capacity, catch frontmatter crossing threshold, preserve 428/409, and track configVersion", async () => {
    const app = Fastify();
    app.addHook("onRequest", async (req: FastifyRequest) => {
      req.lucyAdmin = { session: null, admin: null, stateUnavailable: false, authMode: "open" };
    });
    registerSkillsRoutes(app);
    await app.ready();

    try {
      // Body alone is short (< 120 tokens = 360 bytes), but assembled frontmatter + body > 360 bytes => advise!
      const createBody = {
        domain: "superstore",
        name: "cap-test-skill",
        title: "Capacity Test Skill",
        description: "Testing frontmatter pushing final markdown across capacity threshold",
        status: "published" as const,
        roles_allowed: ["lucy_admin"],
        content: "# SOP\n" + "Short line for crossing threshold.\n".repeat(9)
      };
      expect(Buffer.byteLength(createBody.content, "utf8")).toBeLessThan(360);

      const prevRes = await app.inject({ method: "POST", url: "/api/skills/preview", payload: createBody });
      expect(prevRes.statusCode).toBe(200);
      const prevJson = prevRes.json();
      expect(prevJson.capacity.state).toBe("advise");
      expect(prevJson.capacity.hint).toContain("建议值 120 tokens");

      const createRes = await app.inject({ method: "POST", url: "/api/skills", payload: createBody });
      expect(createRes.statusCode).toBe(201);
      const createJson = createRes.json();
      expect(createJson.capacity).toEqual(prevJson.capacity);

      // Update without expected_version => 428
      const noVerRes = await app.inject({
        method: "PUT",
        url: "/api/skills/superstore/cap-test-skill",
        payload: { ...createBody, content: "# Small" }
      });
      expect(noVerRes.statusCode).toBe(428);

      // Update with stale expected_version => 409
      const staleRes = await app.inject({
        method: "PUT",
        url: "/api/skills/superstore/cap-test-skill",
        payload: { ...createBody, content: "# Small", expected_version: "sha256:stale" }
      });
      expect(staleRes.statusCode).toBe(409);

      // Valid update preview & save (now below threshold => ok)
      const updateBody = {
        ...createBody,
        description: "Tiny",
        content: "# Small",
        expected_version: createJson.skill.file_version
      };
      const updPrev = await app.inject({
        method: "POST",
        url: "/api/skills/superstore/cap-test-skill/preview",
        payload: updateBody
      });
      expect(updPrev.statusCode).toBe(200);
      expect(updPrev.json().capacity.state).toBe("ok");

      const updSave = await app.inject({
        method: "PUT",
        url: "/api/skills/superstore/cap-test-skill",
        payload: updateBody
      });
      expect(updSave.statusCode).toBe(200);
      expect(updSave.json().capacity).toEqual(updPrev.json().capacity);

      // Config version change reflected on subsequent preview
      await writeFile(cfgPath, JSON.stringify(makeCapacityConfig({ configVersion: "v2-rotated" })), "utf8");
      const v2Prev = await app.inject({
        method: "POST",
        url: "/api/skills/superstore/cap-test-skill/preview",
        payload: { ...updateBody, expected_version: updSave.json().skill.file_version }
      });
      expect(v2Prev.statusCode).toBe(200);
      expect(v2Prev.json().capacity.configVersion).toBe("v2-rotated");
    } finally {
      await app.close();
    }
  });

  it("SC-06: Wiki edit/upload preview & save symmetry, service-level 400 vs HTTP 413", async () => {
    // 1. Service-level > 1 MiB throws 400 WIKI_MARKDOWN_TOO_LARGE
    const over1MiB = "# Huge\n" + "a".repeat(1024 * 1024 + 10);
    await expect(
      previewWikiUpload(projectRoot, {
        key: "global/too-big.md",
        markdown: over1MiB,
        mode: "create"
      })
    ).rejects.toMatchObject({ statusCode: 400, code: "WIKI_MARKDOWN_TOO_LARGE" });

    const app = buildServer();
    await app.ready();
    try {
      // 2. HTTP > 1 MiB JSON triggers Fastify 413 FST_ERR_CTP_BODY_TOO_LARGE
      const res413 = await app.inject({
        method: "POST",
        url: "/api/wiki/upload/preview",
        payload: { key: "global/too-big.md", markdown: over1MiB, mode: "create" }
      });
      expect(res413.statusCode).toBe(413);
      const err413 = res413.json();
      expect(err413.code ?? err413.error?.code).toBe("FST_ERR_CTP_BODY_TOO_LARGE");

      // 3. Smaller upload (> threshold 120 tokens, < 1 MiB) succeeds with advise and exact preview/commit symmetry
      const md = "---\ntitle: Cap Wiki\n---\n" + "业务口径说明段落。".repeat(25);
      const upPrev = await app.inject({
        method: "POST",
        url: "/api/wiki/upload/preview",
        payload: {
          key: "global/cap-wiki.md",
          markdown: md,
          mode: "create",
          access: { mode: "set", allowed_roles: ["lucy_admin"] }
        }
      });
      expect(upPrev.statusCode).toBe(200);
      const upPrevJson = upPrev.json();
      expect(upPrevJson.data.capacity.state).toBe("advise");

      const upCommit = await app.inject({
        method: "POST",
        url: "/api/wiki/upload/commit",
        payload: {
          key: "global/cap-wiki.md",
          markdown: md,
          mode: "create",
          access: { mode: "set", allowed_roles: ["lucy_admin"] },
          preview_digest: upPrevJson.data.access.preview_digest
        }
      });
      expect(upCommit.statusCode).toBe(200);
      expect(upCommit.json().data.capacity).toEqual(upPrevJson.data.capacity);

      // 4. Wiki PUT dryRun preview & write symmetry
      const putPrev = await app.inject({
        method: "PUT",
        url: "/api/wiki/global%2Fcap-wiki.md",
        payload: {
          dryRun: true,
          content: "短正文"
        }
      });
      expect(putPrev.statusCode).toBe(200);
      expect(putPrev.json().data.capacity.state).toBe("ok");

      // Stale expected_version => 409
      const putStale = await app.inject({
        method: "PUT",
        url: "/api/wiki/global%2Fcap-wiki.md",
        payload: {
          dryRun: false,
          content: "短正文",
          expected_version: "sha256:stale"
        }
      });
      expect(putStale.statusCode).toBe(409);

      const putSave = await app.inject({
        method: "PUT",
        url: "/api/wiki/global%2Fcap-wiki.md",
        payload: {
          dryRun: false,
          content: "短正文",
          expected_version: putPrev.json().data.currentFileVersion
        }
      });
      expect(putSave.statusCode).toBe(200);
      expect(putSave.json().data.capacity).toEqual(putPrev.json().data.capacity);
    } finally {
      await app.close();
    }
  });

  it("SC-07: Single-table edit (noChanges) and single-table append preview/save return matching data.capacity", async () => {
    const app = buildServer();
    await app.ready();
    try {
      // Single-table edit with no changes => ok + reason: no_changes
      const noChg = await app.inject({
        method: "PUT",
        url: "/api/sources/demo-mysql/sales/orders",
        payload: { dryRun: true, patch: {} }
      });
      expect(noChg.statusCode).toBe(200);
      expect(noChg.json().data.noChanges).toBe(true);
      expect(noChg.json().data.capacity.state).toBe("ok");
      expect(noChg.json().data.capacity.reason).toBe("no_changes");

      // Single-table append (POST /api/schema-manifests/:conn/:schema/tables) dryRun & save
      const appendYaml =
        "descriptions:\n  - " +
        "Detailed business metric table description. ".repeat(15) +
        "\ncolumns:\n  item_id:\n    type: INT\n";
      const appPrev = await app.inject({
        method: "POST",
        url: "/api/schema-manifests/demo-mysql/sales/tables",
        payload: { table: "order_items", yaml: appendYaml, dryRun: true }
      });
      expect(appPrev.statusCode).toBe(200);
      expect(appPrev.json().data.capacity.state).toBe("advise");

      const appSave = await app.inject({
        method: "POST",
        url: "/api/schema-manifests/demo-mysql/sales/tables",
        payload: { table: "order_items", yaml: appendYaml, dryRun: false }
      });
      expect(appSave.statusCode).toBe(200);
      expect(appSave.json().data.capacity).toEqual(appPrev.json().data.capacity);
    } finally {
      await app.close();
    }
  });
});
