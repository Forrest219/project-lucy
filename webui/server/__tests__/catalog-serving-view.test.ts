import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateContentPathsCache } from "../paths";
import { lucyCatalog, resetEffectivePolicyForTests } from "../proxy/acl";
import type { Identity } from "../proxy/identity";
import { atomicState, readTree, statePath, treeHash } from "../semantic-execution-root";

const CONNECTION = "demo-mysql";
const SCHEMA = "dataforai";
const SOURCE = "orders_visible";
const PUBLISHED_WORD = "publishedonlytoken";
const DRAFT_WORD = "draftonlytoken";

function identity(userId: string): Identity {
  return { userId, tokenLabel: "catalog-serving", tokenHashPrefix: "catalog-serving" };
}

function schemaYaml(word: string): string {
  return `tables:
  ${SOURCE}:
    table: ${SCHEMA}.${SOURCE}
    descriptions:
      db: "${word} catalog description"
`;
}

const OVERLAY_YAML = `name: ${SOURCE}
table: ${SCHEMA}.${SOURCE}
grain:
  - order_id
`;

const ACCESS_YAML = `users:
  - id: catalog_agent
    name: Catalog Agent
    enabled: true
    allow:
      tables:
        - ${SCHEMA}.${SOURCE}
      tools:
        - lucy_catalog
        - lucy_read_source
        - connection_list
`;

const KTX_YAML = `connections:
  ${CONNECTION}:
    driver: mysql
    schemas:
      - ${SCHEMA}
    enabled_tables:
      - ${SCHEMA}.${SOURCE}
`;

async function writeProject(root: string): Promise<void> {
  for (const [rel, body] of Object.entries({
    "ktx.yaml": KTX_YAML,
    "webui/config/access.yaml": ACCESS_YAML,
    [`semantic-layer/${CONNECTION}/_schema/${SCHEMA}.yaml`]: schemaYaml(DRAFT_WORD),
    [`semantic-layer/${CONNECTION}/${SOURCE}.yaml`]: OVERLAY_YAML
  })) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body, "utf8");
  }
}

async function installPublishedView(root: string): Promise<string> {
  const boot = randomUUID();
  const viewRoot = statePath(root, "execution-" + boot);
  await mkdir(path.dirname(viewRoot), { recursive: true });
  const files: Record<string, string> = {
    [`semantic-layer/${CONNECTION}/_schema/${SCHEMA}.yaml`]: schemaYaml(PUBLISHED_WORD),
    [`semantic-layer/${CONNECTION}/${SOURCE}.yaml`]: OVERLAY_YAML
  };
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(viewRoot, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, body, "utf8");
  }
  await atomicState(root, "execution-view.json", {
    boot,
    request: "catalog-serving-view-test",
    config: "0".repeat(64),
    tree: treeHash(await readTree(viewRoot)),
    generation: 1,
    version: "0.16.0",
    release: "test",
    manifest: "test"
  });
  return boot;
}

describe("lucyCatalog serving semantic view", () => {
  let root = "";
  const prevProjectRoot = process.env.KTX_PROJECT_ROOT;
  const prevContentRoot = process.env.LUCY_CONTENT_ROOT;
  const prevAuditDb = process.env.LUCY_AUDIT_DB;
  const prevExecutionViews = process.env.LUCY_EXECUTION_VIEWS;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-catalog-serving-"));
    process.env.KTX_PROJECT_ROOT = root;
    process.env.LUCY_CONTENT_ROOT = ".";
    delete process.env.LUCY_AUDIT_DB;
    delete process.env.LUCY_EXECUTION_VIEWS;
    invalidateContentPathsCache();
    resetEffectivePolicyForTests();
    await writeProject(root);
  });

  afterEach(async () => {
    if (prevProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevProjectRoot;
    if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
    if (prevAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = prevAuditDb;
    if (prevExecutionViews === undefined) delete process.env.LUCY_EXECUTION_VIEWS;
    else process.env.LUCY_EXECUTION_VIEWS = prevExecutionViews;
    invalidateContentPathsCache();
    resetEffectivePolicyForTests();
    await rm(root, { recursive: true, force: true });
  });

  it("directed page and no-query control read the published view in managed mode", async () => {
    vi.stubEnv("LUCY_EXECUTION_VIEWS", "1");
    try {
      await installPublishedView(root);

      const publishedPage = await lucyCatalog(identity("catalog_agent"), {
        page: { principal: "catalog_agent", request: { scope: "sources", query: PUBLISHED_WORD, limit: 50 } }
      });
      expect(publishedPage.sources.map((s) => s.sourceName)).toEqual([SOURCE]);
      expect(publishedPage.sources[0]!.description).toContain(PUBLISHED_WORD);
      expect(publishedPage.sources[0]!.description).not.toContain(DRAFT_WORD);

      const draftPage = await lucyCatalog(identity("catalog_agent"), {
        page: { principal: "catalog_agent", request: { scope: "sources", query: DRAFT_WORD, limit: 50 } }
      });
      expect(draftPage.sources).toEqual([]);

      const noQueryPage = await lucyCatalog(identity("catalog_agent"), {
        page: { principal: "catalog_agent", request: { scope: "sources", limit: 50 } }
      });
      expect(noQueryPage.sources.map((s) => s.sourceName)).toEqual([SOURCE]);
      expect(noQueryPage.sources[0]!.description).toContain(PUBLISHED_WORD);
      expect(JSON.stringify(noQueryPage)).not.toContain(DRAFT_WORD);

      const nonPaginated = await lucyCatalog(identity("catalog_agent"));
      expect(nonPaginated.sources.map((s) => s.sourceName)).toEqual([SOURCE]);
      expect(nonPaginated.sources[0]!.description).toContain(PUBLISHED_WORD);
      expect(JSON.stringify(nonPaginated)).not.toContain(DRAFT_WORD);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("directed page and no-query control use the content root when managed views are disabled", async () => {
    delete process.env.LUCY_EXECUTION_VIEWS;

    const draftPage = await lucyCatalog(identity("catalog_agent"), {
      page: { principal: "catalog_agent", request: { scope: "sources", query: DRAFT_WORD, limit: 50 } }
    });
    expect(draftPage.sources.map((s) => s.sourceName)).toEqual([SOURCE]);
    expect(draftPage.sources[0]!.description).toContain(DRAFT_WORD);
    expect(draftPage.sources[0]!.description).not.toContain(PUBLISHED_WORD);

    const publishedPage = await lucyCatalog(identity("catalog_agent"), {
      page: { principal: "catalog_agent", request: { scope: "sources", query: PUBLISHED_WORD, limit: 50 } }
    });
    expect(publishedPage.sources).toEqual([]);

    const noQueryPage = await lucyCatalog(identity("catalog_agent"), {
      page: { principal: "catalog_agent", request: { scope: "sources", limit: 50 } }
    });
    expect(noQueryPage.sources.map((s) => s.sourceName)).toEqual([SOURCE]);
    expect(noQueryPage.sources[0]!.description).toContain(DRAFT_WORD);
    expect(JSON.stringify(noQueryPage)).not.toContain(PUBLISHED_WORD);
  });
});
