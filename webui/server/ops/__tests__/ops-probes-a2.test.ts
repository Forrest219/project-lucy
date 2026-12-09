/**
 * REQ-0228 A2 — `lucy_ops_connection_status`／`semantic_inventory`／`skill_inventory`／`wiki_inventory`：
 * 登记与接线、逐工具授权、只读无副作用、脱敏、缓存诚实性、D12 wiki 清单（SC-01／03／04／05／11／13）。
 */
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROL_PLANE_TOOLS, getOpsToolSpec } from "../control-plane";
import { invokeOpsTool, opsToolDescriptors } from "../ops-tools";
import { runProbe, type ProbeEnvelope } from "../probes/odc";
import {
  connectionStatusDefs,
  CONNECTION_STATUS_ITEM_IDS,
  type ConnectionStatusDeps
} from "../probes/connection-status";
import { defaultSemanticInventoryDeps, semanticInventoryDefs } from "../probes/semantic-inventory";
import { defaultSkillInventoryDeps, skillInventoryDefs } from "../probes/skill-inventory";
import { defaultWikiInventoryDeps, wikiInventoryDefs, type WikiInventoryDeps } from "../probes/wiki-inventory";

const CONNECTION = "lucy_ops_connection_status";
const SEMANTIC = "lucy_ops_semantic_inventory";
const SKILL = "lucy_ops_skill_inventory";
const WIKI = "lucy_ops_wiki_inventory";
const A2_TOOLS = [
  [CONNECTION, "governance"],
  [SEMANTIC, "semantic"],
  [SKILL, "skill"],
  [WIKI, "wiki"]
] as const;

const ACCESS_YAML = `roles:
  inv_all:
    allow:
      ops:
        - tools: [lucy_ops_connection_status]
          asset_kinds: [governance]
          instance_scope: read_only
        - tools: [lucy_ops_semantic_inventory]
          asset_kinds: [semantic]
          instance_scope: read_only
        - tools: [lucy_ops_skill_inventory]
          asset_kinds: [skill]
          instance_scope: read_only
        - tools: [lucy_ops_wiki_inventory]
          asset_kinds: [wiki]
          instance_scope: read_only
  no_wiki:
    allow:
      ops:
        - tools: [lucy_ops_connection_status, lucy_ops_semantic_inventory, lucy_ops_skill_inventory]
          asset_kinds: [governance, semantic, skill]
          instance_scope: read_only
  wrong_domain:
    allow:
      ops:
        - tools: [lucy_ops_wiki_inventory]
          asset_kinds: [semantic]
          instance_scope: read_only
users:
  - { id: inv_agent, name: Inv, enabled: true, roles: [inv_all], tokens: [] }
  - { id: no_wiki_agent, name: NoWiki, enabled: true, roles: [no_wiki], tokens: [] }
  - { id: wrong_agent, name: Wrong, enabled: true, roles: [wrong_domain], tokens: [] }
  - { id: bare_agent, name: Bare, enabled: true, roles: [], tokens: [] }
defaults:
  deny_tools: []
`;
const KTX_YAML = `paths:
  content_root: config
connections: {}
`;

let projectRoot: string;
let previousRoot: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-a2-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  vi.resetModules();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

async function put(rel: string, text: string) {
  const abs = path.join(projectRoot, "config", rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, text, "utf8");
}

async function call(userId: string, toolName: string, args: Record<string, unknown> = {}) {
  return invokeOpsTool({ toolName, args, userId, projectRoot });
}

type Err = { ok: false; error: { code: string; detail?: Record<string, unknown> } };
type Ok = { ok: true; data: Record<string, any> };

async function snapshotTree(root: string): Promise<string> {
  const lines: string[] = [];
  async function walk(dir: string) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        lines.push(`D ${path.relative(root, abs)}`);
        await walk(abs);
      } else {
        const bytes = await readFile(abs);
        lines.push(`F ${path.relative(root, abs)} ${(await stat(abs)).size} ${createHash("sha256").update(bytes).digest("hex")}`);
      }
    }
  }
  await walk(root);
  return lines.join("\n");
}

describe("A2.0 registration and wiring", () => {
  it("registers four read-only probe tools, each in exactly its own domain", () => {
    for (const [name, kind] of A2_TOOLS) {
      const spec = getOpsToolSpec(name)!;
      expect(spec, name).toBeTruthy();
      expect(spec.write).toBe(false);
      expect(spec.connectionScoped).toBe(false);
      expect(spec.ownerOnly).toBe(false);
      expect(spec.managedAssetKinds).toEqual([kind]);
      expect(spec.probe).toBe(true);
    }
    expect(CONTROL_PLANE_TOOLS.filter((tool) => tool.probe).map((tool) => tool.name).sort()).toEqual(
      ["lucy_ops_publish_status", "lucy_ops_runtime_status", CONNECTION, SEMANTIC, SKILL, WIKI, "lucy_ops_diagnose"].sort()
    );
  });

  it("descriptors carry a closed schema without on_demand", () => {
    for (const [name] of A2_TOOLS) {
      const descriptor = opsToolDescriptors().find((entry) => entry.name === name)!;
      const schema = descriptor.inputSchema as { additionalProperties?: boolean; properties?: Record<string, unknown> };
      expect(schema.additionalProperties).toBe(false);
      expect(Object.keys(schema.properties ?? {})).toEqual(["items"]);
    }
  });

  it("each tool succeeds with its own domain grant and returns its own requested item set", async () => {
    await put("wiki/a.md", "# a\n");
    const connection = (await call("inv_agent", CONNECTION)) as Ok;
    expect(connection.ok).toBe(true);
    expect(connection.data.requested).toEqual([...CONNECTION_STATUS_ITEM_IDS]);
    for (const [name, requested] of [
      [SEMANTIC, ["counts"]],
      [SKILL, ["counts"]],
      [WIKI, ["pages"]]
    ] as const) {
      const out = (await call("inv_agent", name)) as Ok;
      expect(out.ok, name).toBe(true);
      expect(out.data.tool).toBe(name);
      expect(out.data.requested).toEqual(requested);
    }
  });

  it("wiki inventory is only granted by an explicit wiki-domain grant (domain-granular authorization)", async () => {
    const denied = (await call("no_wiki_agent", WIKI)) as Err;
    expect(denied.error.code).toBe("ops_not_granted");
    expect(denied.error.detail).toMatchObject({ tool: WIKI });
    const wrong = (await call("wrong_agent", WIKI)) as Err;
    expect(wrong.error.code).toBe("ops_grant_unmatched");
    // 持有其它域探针授权的身份不受影响
    expect(((await call("no_wiki_agent", SEMANTIC)) as Ok).ok).toBe(true);
    expect(((await call("bare_agent", SKILL)) as Err).error.code).toBe("ops_not_granted");
  });

  it("on_demand and any unknown argument are rejected as invalid_arguments (SC-11)", async () => {
    for (const [name] of A2_TOOLS) {
      for (const args of [{ on_demand: true }, { items: ["nope"] }, { items: [] }]) {
        const out = (await call("inv_agent", name, args)) as Err;
        expect(out.error.code, `${name} ${JSON.stringify(args)}`).toBe("invalid_arguments");
      }
    }
  });

  it("leaves the project tree byte-identical for all four tools (SC-04)", async () => {
    await put("wiki/a.md", "---\nallowed_roles: ['*']\n---\nbody\n");
    await put("semantic-layer/c1/_schema/main.yaml", "tables: {}\n");
    await put("skills/x/SKILL.md", "---\nname: x\n---\nbody\n");
    const before = await snapshotTree(projectRoot);
    for (const [name] of A2_TOOLS) expect(((await call("inv_agent", name)) as Ok).ok).toBe(true);
    expect(await snapshotTree(projectRoot)).toBe(before);
  });
});

async function run(tool: string, defs: Parameters<typeof runProbe>[0]["defs"]): Promise<ProbeEnvelope> {
  return runProbe({ tool, defs });
}

describe("semantic_inventory counts", () => {
  it("counts manifest files and overlay files; ignores non-yaml and dotfiles; exposes no names or paths", async () => {
    await put("semantic-layer/conn_alpha/_schema/main.yaml", "tables: {}\n");
    await put("semantic-layer/conn_alpha/orders.yaml", "name: orders\n");
    await put("semantic-layer/conn_alpha/refunds.yaml", "name: refunds\n");
    await put("semantic-layer/conn_alpha/notes.txt", "x");
    await put("semantic-layer/conn_alpha/.hidden.yaml", "x");
    await put("semantic-layer/conn_beta/_schema/other.yaml", "tables: {}\n");
    await put("semantic-layer/conn_beta/items.yaml", "name: items\n");
    const envelope = await run(SEMANTIC, semanticInventoryDefs(await defaultSemanticInventoryDeps(projectRoot)));
    const item = envelope.items.counts!;
    expect(item.read_state).toBe("ok");
    expect(item.coverage_status).toBe("observed");
    expect(item.finding).toBe("normal");
    expect(item.data).toEqual({ manifest_files: 2, overlay_files: 3, connection_dirs: 2, unreadable_dirs_count: 0 });
    const text = JSON.stringify(envelope);
    expect(text).not.toContain("conn_alpha");
    expect(text).not.toContain(projectRoot);
  });

  it("missing semantic-layer root is an honest zero, not an error", async () => {
    const item = (await run(SEMANTIC, semanticInventoryDefs(await defaultSemanticInventoryDeps(projectRoot)))).items.counts!;
    expect(item.read_state).toBe("ok");
    expect(item.data).toMatchObject({ manifest_files: 0, overlay_files: 0, connection_dirs: 0 });
  });

  it("an unreadable connection directory keeps the other counts, goes partial and says so", async () => {
    await put("semantic-layer/ok_conn/orders.yaml", "name: orders\n");
    await put("semantic-layer/bad_conn/orders.yaml", "name: o\n");
    const deps = await defaultSemanticInventoryDeps(projectRoot);
    const real = deps.readdir;
    const item = (
      await run(
        SEMANTIC,
        semanticInventoryDefs({
          ...deps,
          readdir: async (dir, options) => {
            if (dir.endsWith("bad_conn")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
            return real(dir, options);
          }
        })
      )
    ).items.counts!;
    expect(item.read_state).toBe("ok");
    expect(item.coverage_status).toBe("partial");
    expect(item.finding).toBe("attention");
    expect(item.reason).toContain("dir_unreadable");
    expect(item.data).toMatchObject({ overlay_files: 1, unreadable_dirs_count: 1 });
  });

  it("an unreadable root → unready (never a zero)", async () => {
    const deps = await defaultSemanticInventoryDeps(projectRoot);
    const item = (
      await run(
        SEMANTIC,
        semanticInventoryDefs({ ...deps, readdir: async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); } })
      )
    ).items.counts!;
    expect(item.read_state).toBe("unready");
    expect(item.as_of).toBeNull();
    expect(item.data).toBeUndefined();
  });
});

describe("skill_inventory counts (counts only)", () => {
  it("counts skill files by parsing frontmatter; reference markdown and broken files are counted separately; no names", async () => {
    await put("skills/alpha/SKILL.md", "---\nname: alpha-skill\ntitle: Alpha\n---\nbody\n");
    await put("skills/domains/d1/beta.skill.md", "---\nname: beta-skill\n---\nbody\n");
    await put("skills/domains/d1/anchors.md", "# plain reference, no frontmatter\n");
    await put("skills/domains/d1/broken.md", "---\nname: [unclosed\n---\nbody\n");
    const envelope = await run(SKILL, skillInventoryDefs(await defaultSkillInventoryDeps(projectRoot)));
    const item = envelope.items.counts!;
    expect(item.read_state).toBe("ok");
    expect(item.data).toEqual({ skill_files: 2, non_skill_markdown_files: 2, unreadable_files_count: 0, unreadable_dirs_count: 0 });
    expect(item.coverage_status).toBe("observed");
    const text = JSON.stringify(envelope);
    expect(text).not.toContain("alpha");
    expect(text).not.toContain("beta");
  });

  it("missing root → zero; unreadable root → unready", async () => {
    const empty = (await run(SKILL, skillInventoryDefs(await defaultSkillInventoryDeps(projectRoot)))).items.counts!;
    expect(empty.data).toMatchObject({ skill_files: 0 });
    const deps = await defaultSkillInventoryDeps(projectRoot);
    const broken = (
      await run(SKILL, skillInventoryDefs({ ...deps, readdir: async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); } }))
    ).items.counts!;
    expect(broken.read_state).toBe("unready");
  });
});

describe("wiki_inventory (D12, SC-13)", () => {
  const SECRET_BODY = "TOP-SECRET-BODY-9f3a";

  async function seedWiki() {
    await put("wiki/overview.md", "---\nallowed_roles: ['*']\nsl_refs: [orders]\n---\nPublic body\n");
    await put("wiki/finance/奖金分配-机密.md", `---\nallowed_roles: [cfo_only_role]\n---\n${SECRET_BODY}\n`);
    await put("wiki/finance/empty-acl.md", "---\nallowed_roles: []\nsl_refs: [x]\n---\nbody\n");
    await put("wiki/plain.md", "no frontmatter at all\n");
    await put("wiki/bad-acl.md", "---\nallowed_roles: not-an-array\n---\nbody\n");
    await put("wiki/bad-yaml.md", "---\nfoo: [unclosed\n---\nbody\n");
    await put("wiki/notes.txt", "ignored");
  }

  async function inventory(overrides: Partial<WikiInventoryDeps> = {}) {
    const deps = await defaultWikiInventoryDeps(projectRoot);
    const envelope = await run(WIKI, wikiInventoryDefs({ ...deps, readHolds: async () => ({ available: true, held: new Set(), storePresent: true }), ...overrides }));
    return { envelope, item: envelope.items.pages!, data: envelope.items.pages!.data as any };
  }

  it("lists every page including pages the caller could not read, with ACL state categories, never body or role names", async () => {
    await seedWiki();
    const { envelope, item, data } = await inventory();
    expect(item.read_state).toBe("ok");
    expect(data.list_completeness).toBe("complete");
    expect(data.hold_projection).toBe("ok");
    expect(data.hold_store_present).toBe(true);
    expect(data.total).toBe(6);
    expect(data.enumerated_count).toBe(6);
    const byKey = new Map<string, any>(data.pages.map((page: any) => [page.key, page]));
    expect([...byKey.keys()].sort()).toEqual(
      ["bad-acl.md", "bad-yaml.md", "finance/empty-acl.md", "finance/奖金分配-机密.md", "overview.md", "plain.md"].sort()
    );
    expect(byKey.get("overview.md")).toMatchObject({ acl_state: "all", sl_refs_missing: false, held: false, directory: "" });
    expect(byKey.get("finance/奖金分配-机密.md")).toMatchObject({ acl_state: "roles", sl_refs_missing: true, directory: "finance" });
    expect(byKey.get("finance/empty-acl.md")).toMatchObject({ acl_state: "empty", sl_refs_missing: false });
    expect(byKey.get("plain.md")).toMatchObject({ acl_state: "missing" });
    expect(byKey.get("bad-acl.md")).toMatchObject({ acl_state: "corrupt", sl_refs_missing: null });
    expect(byKey.get("bad-yaml.md")).toMatchObject({ acl_state: "corrupt", sl_refs_missing: null });
    for (const page of byKey.values()) expect(typeof page.updated_at).toBe("string");
    const text = JSON.stringify(envelope);
    expect(text).not.toContain(SECRET_BODY);
    expect(text).not.toContain("Public body");
    expect(text).not.toContain("cfo_only_role");
    expect(text).not.toContain(projectRoot);
  });

  it("① hold projection unreadable (enumeration complete): all rows kept, total exact, held unknown", async () => {
    await seedWiki();
    const { item, data } = await inventory({ readHolds: async () => ({ available: false, held: new Set(), storePresent: true }) });
    expect(data.hold_projection).toBe("unreadable");
    expect(data.total).toBe(6);
    expect(data.pages.every((page: any) => page.held === "unknown")).toBe(true);
    expect(item.finding).toBe("attention");
    expect(item.coverage_status).toBe("partial");
    expect(item.reason).toContain("hold_projection_unreadable");
  });

  it("held pages are marked from the projection", async () => {
    await seedWiki();
    const { data } = await inventory({ readHolds: async () => ({ available: true, held: new Set(["overview.md"]), storePresent: true }) });
    expect(data.pages.find((page: any) => page.key === "overview.md").held).toBe(true);
    expect(data.pages.find((page: any) => page.key === "plain.md").held).toBe(false);
  });

  it("m3 — absent security store keeps hold_projection ok but discloses hold_store_present:false (empty projection is unverified)", async () => {
    await seedWiki();
    const { data } = await inventory({ readHolds: async () => ({ available: true, held: new Set(), storePresent: false }) });
    expect(data.hold_projection).toBe("ok");
    expect(data.hold_store_present).toBe(false);
    expect(data.pages.every((page: any) => page.held === false)).toBe(true);
  });

  it("② one unreadable subdirectory: enumerated rows kept, partial, total null, siblings still returned", async () => {
    await seedWiki();
    await put("wiki/locked/inside.md", "x");
    const deps = await defaultWikiInventoryDeps(projectRoot);
    const real = deps.readdir;
    const { item, data } = await inventory({
      readdir: async (dir: string, options: any) => {
        if (dir.endsWith(`${path.sep}locked`)) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        return real(dir, options);
      }
    });
    expect(item.read_state).toBe("ok");
    expect(data.list_completeness).toBe("partial");
    expect(data.total).toBeNull();
    expect(data.unreadable_dirs_count).toBe(1);
    expect(data.enumerated_count).toBe(6);
    expect(data.pages.map((page: any) => page.key)).toContain("finance/empty-acl.md");
    expect(item.coverage_status).toBe("partial");
    expect(item.reason).toContain("dir_unreadable");
  });

  it("③ bad ACL or bad YAML is `corrupt` (never `missing`) and counted", async () => {
    await put("wiki/bad-acl.md", "---\nallowed_roles: [ok, '*']\n---\nbody\n");
    const { data } = await inventory();
    expect(data.enumerated_count).toBe(1);
    expect(data.pages[0]).toMatchObject({ key: "bad-acl.md", acl_state: "corrupt" });
  });

  it("④ a file that cannot be read is `unreadable` and counted", async () => {
    await put("wiki/one.md", "---\nallowed_roles: ['*']\n---\nx\n");
    await put("wiki/two.md", "x");
    const deps = await defaultWikiInventoryDeps(projectRoot);
    const real = deps.readFile;
    const { data } = await inventory({
      readFile: async (file: string, encoding: any) => {
        if (file.endsWith("two.md")) throw Object.assign(new Error("EIO"), { code: "EIO" });
        return real(file, encoding);
      }
    });
    expect(data.enumerated_count).toBe(2);
    expect(data.pages.find((page: any) => page.key === "two.md")).toMatchObject({ acl_state: "unreadable", sl_refs_missing: null });
    expect(data.pages.find((page: any) => page.key === "one.md")).toMatchObject({ acl_state: "all" });
  });

  it("⑤ sensitive page names and frozen pages are both listed (explicit wiki grant only)", async () => {
    await put("wiki/高管薪酬/调薪名单.md", "---\nallowed_roles: [hr]\n---\nx\n");
    const { data } = await inventory({ readHolds: async () => ({ available: true, held: new Set(["高管薪酬/调薪名单.md"]), storePresent: true }) });
    expect(data.pages).toHaveLength(1);
    expect(data.pages[0]).toMatchObject({ key: "高管薪酬/调薪名单.md", directory: "高管薪酬", held: true, acl_state: "roles" });
  });

  it("empty or missing wiki root is an honest empty complete list; an unreadable root is unready", async () => {
    const { data } = await inventory();
    expect(data).toMatchObject({ total: 0, enumerated_count: 0, list_completeness: "complete" });
    const deps = await defaultWikiInventoryDeps(projectRoot);
    const { item } = await inventory({ readdir: async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); } });
    expect(item.read_state).toBe("unready");
    expect(item.reason).toContain("wiki_root_unreadable");
    expect(deps).toBeTruthy();
  });

  it("the row cap is disclosed (rows_truncated, partial) instead of silently dropping pages", async () => {
    for (let index = 0; index < 5; index += 1) await put(`wiki/p${index}.md`, "x");
    const { item, data } = await inventory({ maxRows: 3 });
    expect(data.pages).toHaveLength(3);
    expect(data.rows_truncated).toBe(true);
    expect(data.enumerated_count).toBe(5);
    expect(item.coverage_status).toBe("partial");
    expect(item.reason).toContain("rows_truncated");
  });
});

describe("connection_status (N-02 / N-11 cache honesty, SC-11)", () => {
  const NOW = new Date("2026-12-09T12:00:00.000Z");

  function deps(overrides: Partial<ConnectionStatusDeps> = {}): ConnectionStatusDeps {
    return {
      projectRoot,
      now: () => NOW,
      readConnections: async () => [
        {
          id: "c1",
          origin: "ktx",
          driver: "mysql",
          engine: "mysql",
          wireProtocol: "mysql",
          host: "db.internal.example",
          port: "3306",
          database: "secretdb",
          passwordSource: "inline",
          schemas: ["s1", "s2"],
          enabledTables: ["s1.a", "s1.b"]
        } as any
      ],
      scanCatalog: async () => ({ logicalNames: ["s1.a", "s1.b", "s1.c"] }),
      cacheReachable: () => true,
      peekTestResult: () => null,
      currentGeneration: () => 7,
      readSnapshotsText: async () => null,
      ...overrides
    };
  }

  const snapshotFile = (entries: Record<string, unknown>) => JSON.stringify({ version: 1, entries });
  const pair = (generation: number, prevCols: number, curCols: number, fetchedAt = "2026-12-09T11:00:00.000Z") => ({
    current: {
      connectionId: "c1", schema: "s1", generation, provider: "ktx_sql", fetchedAt,
      tables: [{ table: "orders", columnCount: curCols }, { table: "stable", columnCount: 3 }]
    },
    previous: {
      connectionId: "c1", schema: "s1", generation, provider: "ktx_sql", fetchedAt: "2026-12-09T10:00:00.000Z",
      tables: [{ table: "orders", columnCount: prevCols }, { table: "stable", columnCount: 3 }]
    }
  });

  async function items(d: ConnectionStatusDeps) {
    return (await run(CONNECTION, connectionStatusDefs(d))).items;
  }

  it("inventory: whitelisted fields only and counts; no host, port, database or secret source", async () => {
    const out = await items(deps());
    const inventory = out.inventory!;
    expect(inventory.read_state).toBe("ok");
    expect((inventory.data as any).connections).toEqual([
      { id: "c1", origin: "ktx", driver: "mysql", engine: "mysql", wire_protocol: "mysql", schemas_count: 2, enabled_tables_count: 2, discovered_tables_count: 3 }
    ]);
    const text = JSON.stringify(out);
    for (const secret of ["db.internal.example", "3306", "secretdb", "inline"]) expect(text).not.toContain(secret);
  });

  it("inventory: a connection whose catalog scan fails is listed with discovered_tables_count null (never 0) and the item is partial", async () => {
    const out = await items(deps({ scanCatalog: async () => { throw new Error("boom /secret/path"); } }));
    const inventory = out.inventory!;
    expect(inventory.read_state).toBe("ok");
    expect((inventory.data as any).connections[0].discovered_tables_count).toBeNull();
    expect(inventory.coverage_status).toBe("partial");
    expect(inventory.reason).toContain("catalog_scan_failed");
    expect(JSON.stringify(inventory)).not.toContain("/secret/path");
  });

  it("inventory: unreadable ktx.yaml → unready (not an empty list)", async () => {
    const out = await items(deps({ readConnections: async () => { throw new Error("EIO"); } }));
    expect(out.inventory!.read_state).toBe("unready");
    expect(out.inventory!.as_of).toBeNull();
  });

  it("last_test_result: cache not reachable from this process → unready cache_not_reachable", async () => {
    const out = await items(deps({ cacheReachable: () => false }));
    expect(out.last_test_result!.read_state).toBe("unready");
    expect(out.last_test_result!.reason).toContain("cache_not_reachable");
  });

  it("last_test_result: nothing cached → unready no_cached_result (not 'healthy')", async () => {
    const out = await items(deps());
    expect(out.last_test_result!.read_state).toBe("unready");
    expect(out.last_test_result!.reason).toContain("no_cached_result");
  });

  it("last_test_result: returns the last stored result with age as a stale cache; free text and command output never leak", async () => {
    const out = await items(
      deps({
        peekTestResult: () => ({
          data: {
            status: "error", latencyMs: 41, exitCode: 1,
            reason: "ECONNREFUSED db.internal.example:3306 user=root",
            stdout: "SELECT secret", stderr: "stack /Users/x/y", command: "ktx connection test c1", detail: "host=db"
          },
          at: NOW.getTime() - 90_000,
          generation: 7
        })
      })
    );
    const item = out.last_test_result!;
    expect(item.read_state).toBe("ok");
    expect(item.stale).toBe(true);
    expect(item.cache_age_seconds).toBe(90);
    expect(item.reason).toContain("stale_cache");
    expect(item.finding).toBe("attention");
    expect(item.as_of).toBe(new Date(NOW.getTime() - 90_000).toISOString());
    expect((item.data as any).connections[0]).toEqual({
      connection_id: "c1", status: "error", latency_ms: 41, exit_code: 1, cached_age_seconds: 90, generation_current: true
    });
    const text = JSON.stringify(item);
    for (const secret of ["ECONNREFUSED", "db.internal.example", "SELECT secret", "/Users/x/y", "ktx connection test"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("last_test_result: a result from an older configuration generation is flagged, not hidden", async () => {
    const out = await items(
      deps({ peekTestResult: () => ({ data: { status: "ok", latencyMs: 5, exitCode: 0 }, at: NOW.getTime() - 1000, generation: 3 }) })
    );
    expect((out.last_test_result!.data as any).connections[0]).toMatchObject({ status: "ok", generation_current: false });
    expect(out.last_test_result!.finding).toBe("attention");
    expect(out.last_test_result!.reason).toContain("generation_changed");
  });

  it("column_drift: no snapshot file → unready no_verified_cache", async () => {
    const out = await items(deps());
    expect(out.column_drift!.read_state).toBe("unready");
    expect(out.column_drift!.reason).toContain("no_verified_cache");
    expect(out.column_drift!.coverage_status).toBe("unknown");
  });

  it("column_drift: snapshots only from an older generation are not verified → no_verified_cache", async () => {
    const out = await items(deps({ readSnapshotsText: async () => snapshotFile({ "c1\u0000s1": pair(2, 3, 4) }) }));
    expect(out.column_drift!.reason).toContain("no_verified_cache");
  });

  it("column_drift: corrupt file → corrupt_cache; read error → state_io_error (never an empty drift)", async () => {
    const corrupt = await items(deps({ readSnapshotsText: async () => "{not json" }));
    expect(corrupt.column_drift!.reason).toContain("corrupt_cache");
    const shape = await items(deps({ readSnapshotsText: async () => JSON.stringify({ version: 1, entries: [] }) }));
    expect(shape.column_drift!.reason).toContain("corrupt_cache");
    const io = await items(deps({ readSnapshotsText: async () => { throw new Error("EIO"); } }));
    expect(io.column_drift!.reason).toContain("state_io_error");
  });

  it("column_drift: verified cache → drifted tables list as a stale cache with age, always partial coverage", async () => {
    const out = await items(deps({ readSnapshotsText: async () => snapshotFile({ "c1\u0000s1": pair(7, 3, 5) }) }));
    const item = out.column_drift!;
    expect(item.read_state).toBe("ok");
    expect(item.stale).toBe(true);
    expect(item.cache_age_seconds).toBe(3600);
    expect(item.coverage_status).toBe("partial");
    expect(item.finding).toBe("attention");
    expect(item.as_of).toBe("2026-12-09T11:00:00.000Z");
    expect(item.data).toMatchObject({
      drifted_tables_total: 1,
      schemas_compared: 1,
      schemas_without_baseline: 0,
      drifted_tables: [{ connection_id: "c1", table: "s1.orders", columns_before: 3, columns_after: 5 }]
    });
  });

  it("column_drift: no drift → normal; a schema without a baseline is disclosed and never counted as 'no drift'", async () => {
    const same = await items(deps({ readSnapshotsText: async () => snapshotFile({ "c1\u0000s1": pair(7, 3, 3) }) }));
    expect(same.column_drift!.finding).toBe("normal");
    expect(same.column_drift!.data).toMatchObject({ drifted_tables_total: 0, schemas_compared: 1 });
    const noBaseline = await items(
      deps({
        readSnapshotsText: async () =>
          snapshotFile({ "c1\u0000s1": { current: pair(7, 3, 3).current } })
      })
    );
    expect(noBaseline.column_drift!.data).toMatchObject({ schemas_compared: 0, schemas_without_baseline: 1 });
    expect(noBaseline.column_drift!.reason).toContain("no_baseline");
    expect(noBaseline.column_drift!.finding).toBe("attention");
  });
});
