// Lucy v0.25 — D1/D3/D6: semantic identity resolution, dependency closure and
// the shared capacity limits.
//
// Coverage:
//  - Identity is derived from the Schema Manifest model, never from a file
//    name (the `manifestSchemaFromTables` heuristic is replaced).
//  - Same table name in two schemas of ONE connection shares one overlay
//    file → selecting one of them is blocked (V01 / Spec §4.4).
//  - Same table name in TWO connections stays two distinct objects.
//  - A partial identity query that matches several model entries is an
//    ambiguity, never a silent first match.
//  - The dependency closure lists read-only dependencies separately and never
//    promotes a dependency to a writable target.
//  - A missing / ambiguous join reference blocks the whole closure.
//  - The shared limit definitions reject over-limit input without truncating.

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SemanticIdentityError,
  buildSemanticModelIndex,
  computeUnselectedSharedTargets,
  createSemanticPhaseReadContext,
  formatSemanticIdentity,
  readSemanticJoinReferences,
  resolveSemanticDependencyClosure,
  resolveSemanticIdentity,
  sortUniqueSemanticIdentities,
  type SemanticTableIdentity
} from "../semantic-identity";
import {
  SEMANTIC_BATCH_LIMITS,
  SemanticLimitError,
  assertDependencyLimit,
  assertPackageWithinImportLimits,
  assertSelectedTableLimit,
  assertSingleYamlLimit,
  assertUnpackedLimit,
  assertYamlEntryLimit,
  assertZipLimit
} from "../semantic-limits";
import { resolveSemanticScope } from "../semantic-scopes";

// REQ-0173 SC-02 — real, per-path read/parse counters around the REAL fs, YAML
// parser and content-root resolver. The module graph is untouched apart from
// counting pass-throughs, so every assertion below is on real attempts against
// real temp files.
const phaseCounters = vi.hoisted(() => {
  const state = {
    contentRootResolutions: 0,
    parseAttempts: 0,
    yamlReads: new Map<string, number>(),
    reset(): void {
      state.contentRootResolutions = 0;
      state.parseAttempts = 0;
      state.yamlReads.clear();
    }
  };
  return state;
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: async (file: unknown, options?: unknown) => {
      const name = String(file);
      if (options === "utf8" && name.includes("/semantic-layer/")) {
        phaseCounters.yamlReads.set(name, (phaseCounters.yamlReads.get(name) ?? 0) + 1);
      }
      return (actual.readFile as (target: unknown, opts?: unknown) => Promise<unknown>)(file, options);
    }
  };
});

vi.mock("yaml", async (importOriginal) => {
  const actual = await importOriginal<typeof import("yaml")>();
  return {
    ...actual,
    parseDocument: (...args: Parameters<typeof actual.parseDocument>) => {
      phaseCounters.parseAttempts += 1;
      return actual.parseDocument(...args);
    }
  };
});

vi.mock("../paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../paths")>();
  return {
    ...actual,
    resolveContentPaths: async (root: string) => {
      phaseCounters.contentRootResolutions += 1;
      return actual.resolveContentPaths(root);
    }
  };
});

let projectRoot: string;
let previousContentRoot: string | undefined;

async function writeFileAt(relPath: string, content: string): Promise<void> {
  const abs = path.join(projectRoot, relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
}

async function makeProject(): Promise<void> {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-v025-identity-"));
  await writeFileAt(
    "ktx.yaml",
    `connections:
  shop-db:
    driver: postgres
    schemas:
      - public
      - archive
    enabled_tables:
      - public.orders
  warehouse-db:
    driver: mysql
    schemas:
      - public
    enabled_tables:
      - public.orders
`
  );
}

/** shop-db / public / orders */
async function seedSingleConnection(): Promise<void> {
  await writeFileAt(
    "semantic-layer/shop-db/_schema/public.yaml",
    `tables:
  orders:
    table: public.orders
    columns:
      - name: id
        type: number
`
  );
  await writeFileAt(
    "semantic-layer/shop-db/orders.yaml",
    `name: orders
table: public.orders
`
  );
}

beforeEach(async () => {
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  await makeProject();
});

afterEach(async () => {
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
});

describe("D1 identity resolution contract", () => {
  it("resolves an identity from the manifest model, not from the file name", async () => {
    await seedSingleConnection();
    const index = await buildSemanticModelIndex(projectRoot);

    expect(index.entries).toHaveLength(1);
    const entry = index.byKey.get("shop-db/public/orders");
    expect(entry).toBeDefined();
    expect(entry?.manifestRelPath).toBe("semantic-layer/shop-db/_schema/public.yaml");
    expect(entry?.overlayRelPath).toBe("semantic-layer/shop-db/orders.yaml");
    expect(entry?.qualifiedName).toBe("public.orders");
    expect(entry?.overlayExists).toBe(true);
  });

  it("keeps a SQL Server three-part physical name instead of falling back to the logical name", async () => {
    await writeFileAt(
      "semantic-layer/sql_server/_schema/BIDM.yaml",
      `tables:
  hs_sy_company_metric:
    table: bidm.dbo.hs_sy_company_metric
`
    );
    const index = await buildSemanticModelIndex(projectRoot);
    const entry = index.byKey.get("sql_server/BIDM/hs_sy_company_metric");
    expect(entry?.qualifiedName).toBe("bidm.dbo.hs_sy_company_metric");
    expect(entry?.physicalSchema).toBe("bidm.dbo");
    expect(entry?.physicalTable).toBe("hs_sy_company_metric");
    expect(entry?.schemaMismatch).toBe(false);
    expect(index.byQualifiedName.get("bidm.dbo.hs_sy_company_metric")).toHaveLength(1);
  });

  it("keeps same-named tables of two connections apart", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/warehouse-db/_schema/public.yaml",
      `tables:
  orders:
    table: public.orders
`
    );

    const index = await buildSemanticModelIndex(projectRoot);
    expect(index.connections).toEqual(["shop-db", "warehouse-db"]);

    const shop = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "public",
      table: "orders"
    });
    const warehouse = resolveSemanticIdentity(index, {
      connectionId: "warehouse-db",
      schema: "public",
      table: "orders"
    });

    expect(formatSemanticIdentity(shop.identity)).toBe("shop-db/public/orders");
    expect(formatSemanticIdentity(warehouse.identity)).toBe("warehouse-db/public/orders");
    expect(shop.overlayRelPath).not.toBe(warehouse.overlayRelPath);
  });

  it("blocks a partial identity query that matches several model entries", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/warehouse-db/_schema/public.yaml",
      `tables:
  orders:
    table: public.orders
`
    );
    const index = await buildSemanticModelIndex(projectRoot);

    expect(() => resolveSemanticIdentity(index, { table: "orders" })).toThrowError(
      /匹配到 2 个对象/
    );
    try {
      resolveSemanticIdentity(index, { table: "orders" });
      expect.unreachable("ambiguous identity must not resolve");
    } catch (error) {
      expect(error).toBeInstanceOf(SemanticIdentityError);
      expect((error as SemanticIdentityError).code).toBe("IDENTITY_AMBIGUOUS");
      expect((error as SemanticIdentityError).identities).toHaveLength(2);
    }
  });

  it("reports a missing identity instead of guessing", async () => {
    await seedSingleConnection();
    const index = await buildSemanticModelIndex(projectRoot);

    try {
      resolveSemanticIdentity(index, { connectionId: "shop-db", schema: "public", table: "ghost" });
      expect.unreachable("missing identity must not resolve");
    } catch (error) {
      expect((error as SemanticIdentityError).code).toBe("IDENTITY_NOT_FOUND");
    }
  });
});

describe("D3/D4 shared overlay targets", () => {
  it("blocks selecting one of two tables that share one overlay file", async () => {
    await seedSingleConnection();
    // Same connection, second schema, same source name → same overlay file.
    await writeFileAt(
      "semantic-layer/shop-db/_schema/archive.yaml",
      `tables:
  orders:
    table: archive.orders
`
    );

    const index = await buildSemanticModelIndex(projectRoot);
    const publicOrders = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "public",
      table: "orders"
    });
    const archiveOrders = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "archive",
      table: "orders"
    });
    expect(formatSemanticIdentity(publicOrders.identity)).toBe("shop-db/public/orders");
    expect(formatSemanticIdentity(archiveOrders.identity)).toBe("shop-db/archive/orders");
    expect(publicOrders.identity).not.toEqual(archiveOrders.identity);

    const selected: SemanticTableIdentity[] = [
      { connectionId: "shop-db", schema: "public", table: "orders" }
    ];

    const impacted = computeUnselectedSharedTargets(index, selected);
    expect(impacted.map(formatSemanticIdentity)).toEqual(["shop-db/archive/orders"]);

    const closure = await resolveSemanticDependencyClosure(projectRoot, index, selected);
    expect(closure.unselectedImpact.map(formatSemanticIdentity)).toEqual([
      "shop-db/archive/orders"
    ]);
  });

  it("does not report a shared target when both tables are selected", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/shop-db/_schema/archive.yaml",
      `tables:
  orders:
    table: archive.orders
`
    );
    const index = await buildSemanticModelIndex(projectRoot);
    const closure = await resolveSemanticDependencyClosure(projectRoot, index, [
      { connectionId: "shop-db", schema: "public", table: "orders" },
      { connectionId: "shop-db", schema: "archive", table: "orders" }
    ]);
    expect(closure.unselectedImpact).toEqual([]);
  });
});

describe("D3 dependency closure", () => {
  it("lists read-only dependencies separately and never promotes them to targets", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:
  orders:
    table: public.orders
  customers:
    table: public.customers
`
    );
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      `name: orders
table: public.orders
joins:
  - to: customers
    on: orders.customer_id = customers.id
    relationship: many_to_one
`
    );

    const index = await buildSemanticModelIndex(projectRoot);
    const closure = await resolveSemanticDependencyClosure(
      projectRoot,
      index,
      [{ connectionId: "shop-db", schema: "public", table: "orders" }]
    );

    expect(closure.selected.map(formatSemanticIdentity)).toEqual(["shop-db/public/orders"]);
    expect(closure.dependencyIdentities.map(formatSemanticIdentity)).toEqual([
      "shop-db/public/customers"
    ]);
    expect(closure.dependencies[0]?.relation).toBe("same_schema");
    // A dependency is never a writable target.
    expect(closure.dependencyIdentities).not.toContainEqual(closure.selected[0]);
  });

  it("resolves a cross-connection reference and marks the relation", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/warehouse-db/_schema/public.yaml",
      `tables:
  orders:
    table: public.orders
`
    );
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      `name: orders
table: public.orders
joins:
  - to: public.orders
    on: orders.id = orders.id
    relationship: many_to_one
`
    );

    const index = await buildSemanticModelIndex(projectRoot);
    const closure = await resolveSemanticDependencyClosure(
      projectRoot,
      index,
      [{ connectionId: "shop-db", schema: "public", table: "orders" }]
    );
    // Same connection resolves first; the cross-connection twin is not guessed.
    expect(closure.dependencyIdentities).toEqual([]);
  });

  it("blocks when a join reference cannot be resolved", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      `name: orders
table: public.orders
joins:
  - to: ghost_table
    on: orders.id = ghost.id
    relationship: many_to_one
`
    );
    const index = await buildSemanticModelIndex(projectRoot);

    await expect(
      resolveSemanticDependencyClosure(projectRoot, index, [
        { connectionId: "shop-db", schema: "public", table: "orders" }
      ])
    ).rejects.toThrowError(/DEPENDENCY_NOT_FOUND|找不到该表/);
  });

  it("blocks when a join reference is ambiguous across schemas", async () => {
    await seedSingleConnection();
    await writeFileAt(
      "semantic-layer/shop-db/_schema/archive.yaml",
      `tables:
  customers:
    table: archive.customers
`
    );
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:
  orders:
    table: public.orders
  customers:
    table: public.customers
`
    );
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      `name: orders
table: public.orders
joins:
  - to: customers
    on: orders.customer_id = customers.id
    relationship: many_to_one
`
    );
    const index = await buildSemanticModelIndex(projectRoot);

    await expect(
      resolveSemanticDependencyClosure(projectRoot, index, [
        { connectionId: "shop-db", schema: "public", table: "orders" }
      ])
    ).rejects.toThrowError(/同名歧义必须阻断/);
  });
});

describe("SC-02 (REQ-0173) per-phase semantic read deduplication", () => {
  function readAttempts(relPath: string): number {
    return phaseCounters.yamlReads.get(path.join(projectRoot, relPath)) ?? 0;
  }

  function totalReadAttempts(): number {
    return [...phaseCounters.yamlReads.values()].reduce((sum, count) => sum + count, 0);
  }

  it("200 tables share one Manifest: one content-root resolution, ≤1 read/parse per path per phase", async () => {
    const names = Array.from({ length: 200 }, (_, index) => `t${String(index).padStart(3, "0")}`);
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:\n${names.map((name) => `  ${name}:\n    table: public.${name}\n`).join("")}`
    );
    for (const name of names) {
      await writeFileAt(
        `semantic-layer/shop-db/${name}.yaml`,
        name === "t000"
          ? `name: t000\ntable: public.t000\n`
          : `name: ${name}\ntable: public.${name}\njoins:\n  - to: t000\n    on: ${name}.id = t000.id\n`
      );
    }
    const selected: SemanticTableIdentity[] = names.map((name) => ({
      connectionId: "shop-db",
      schema: "public",
      table: name
    }));

    phaseCounters.reset();
    const phase = await createSemanticPhaseReadContext(projectRoot);
    const index = await buildSemanticModelIndex(projectRoot, phase);
    expect(index.entries).toHaveLength(200);
    const closure = await resolveSemanticDependencyClosure(projectRoot, index, selected, phase);

    // The shared Manifest and every overlay were read and parsed exactly once.
    expect(phaseCounters.contentRootResolutions).toBe(1);
    expect(readAttempts("semantic-layer/shop-db/_schema/public.yaml")).toBe(1);
    for (const name of names) {
      expect(readAttempts(`semantic-layer/shop-db/${name}.yaml`)).toBe(1);
    }
    expect(totalReadAttempts()).toBe(201);
    expect(phaseCounters.parseAttempts).toBe(201);

    // A context-free call is its own fresh phase: identical closure, its own
    // reads — an earlier phase's results are never served as authority.
    const control = await resolveSemanticDependencyClosure(projectRoot, index, selected);
    expect(control.dependencies).toEqual(closure.dependencies);
    expect(control.dependencyIdentities).toEqual(closure.dependencyIdentities);
    expect(control.unselectedImpact).toEqual(closure.unselectedImpact);
    expect(phaseCounters.contentRootResolutions).toBe(2);
    expect(readAttempts("semantic-layer/shop-db/_schema/public.yaml")).toBe(2);
    expect(totalReadAttempts()).toBe(402);
  });

  it("caches absent and broken outcomes once per canonical path with diagnostics, and re-observes them in a fresh phase", async () => {
    // Two schemas of one connection share each of the two overlay files.
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:\n  ghost:\n    table: public.ghost\n  bad:\n    table: public.bad\n`
    );
    await writeFileAt(
      "semantic-layer/shop-db/_schema/archive.yaml",
      `tables:\n  ghost:\n    table: archive.ghost\n  bad:\n    table: archive.bad\n`
    );
    await writeFileAt("semantic-layer/shop-db/bad.yaml", "::: not yaml :::\n");

    phaseCounters.reset();
    const phase = await createSemanticPhaseReadContext(projectRoot);
    const index = await buildSemanticModelIndex(projectRoot, phase);
    const publicGhost = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "public",
      table: "ghost"
    });
    const archiveGhost = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "archive",
      table: "ghost"
    });
    const publicBad = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "public",
      table: "bad"
    });
    const archiveBad = resolveSemanticIdentity(index, {
      connectionId: "shop-db",
      schema: "archive",
      table: "bad"
    });

    // Absent overlay: both schema owners share one real read attempt.
    expect(await readSemanticJoinReferences(projectRoot, publicGhost, phase)).toEqual([]);
    expect(await readSemanticJoinReferences(projectRoot, archiveGhost, phase)).toEqual([]);
    expect(readAttempts("semantic-layer/shop-db/ghost.yaml")).toBe(1);

    // Broken overlay: diagnostics preserved for every consumer, one attempt.
    for (const entry of [publicBad, archiveBad]) {
      try {
        await readSemanticJoinReferences(projectRoot, entry, phase);
        expect.unreachable("a broken overlay must block");
      } catch (error) {
        expect(error).toBeInstanceOf(SemanticIdentityError);
        expect((error as SemanticIdentityError).code).toBe("SEMANTIC_MODEL_UNREADABLE");
        expect((error as SemanticIdentityError).message).toContain("bad.yaml");
        expect((error as SemanticIdentityError).message).toContain("yaml_parse_failed");
      }
    }
    expect(readAttempts("semantic-layer/shop-db/bad.yaml")).toBe(1);
    // 2 manifest parses + 1 failed overlay parse — nothing re-parsed.
    expect(phaseCounters.parseAttempts).toBe(3);
    expect(totalReadAttempts()).toBe(4);
    expect(phaseCounters.contentRootResolutions).toBe(1);

    // A fresh phase re-observes the file instead of serving the broken cache.
    await writeFileAt(
      "semantic-layer/shop-db/bad.yaml",
      "name: bad\njoins:\n  - to: ghost\n    on: bad.id = ghost.id\n"
    );
    const fresh = await createSemanticPhaseReadContext(projectRoot);
    expect(await readSemanticJoinReferences(projectRoot, publicBad, fresh)).toEqual(["ghost"]);
    expect(readAttempts("semantic-layer/shop-db/bad.yaml")).toBe(2);
    expect(phaseCounters.contentRootResolutions).toBe(2);
  });

  it("a fresh phase re-reads a changed Manifest/overlay instead of an earlier phase's view", async () => {
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:\n  orders:\n    table: public.orders\n  customers:\n    table: public.customers\n  refunds:\n    table: public.refunds\n`
    );
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      "name: orders\ntable: public.orders\njoins:\n  - to: customers\n    on: orders.id = customers.id\n"
    );
    await writeFileAt("semantic-layer/shop-db/customers.yaml", "name: customers\ntable: public.customers\n");

    phaseCounters.reset();
    const phase1 = await createSemanticPhaseReadContext(projectRoot);
    const index1 = await buildSemanticModelIndex(projectRoot, phase1);
    const closure1 = await resolveSemanticDependencyClosure(
      projectRoot,
      index1,
      [{ connectionId: "shop-db", schema: "public", table: "orders" }],
      phase1
    );
    expect(closure1.dependencyIdentities.map(formatSemanticIdentity)).toEqual([
      "shop-db/public/customers"
    ]);
    expect(readAttempts("semantic-layer/shop-db/orders.yaml")).toBe(1);

    // The overlay changes AFTER the preview phase; the next phase must see it.
    await writeFileAt(
      "semantic-layer/shop-db/orders.yaml",
      "name: orders\ntable: public.orders\njoins:\n  - to: refunds\n    on: orders.id = refunds.id\n"
    );
    const phase2 = await createSemanticPhaseReadContext(projectRoot);
    const index2 = await buildSemanticModelIndex(projectRoot, phase2);
    const closure2 = await resolveSemanticDependencyClosure(
      projectRoot,
      index2,
      [{ connectionId: "shop-db", schema: "public", table: "orders" }],
      phase2
    );
    expect(closure2.dependencyIdentities.map(formatSemanticIdentity)).toEqual([
      "shop-db/public/refunds"
    ]);
    // Every path was re-read exactly once in the fresh phase.
    expect(readAttempts("semantic-layer/shop-db/_schema/public.yaml")).toBe(2);
    expect(readAttempts("semantic-layer/shop-db/orders.yaml")).toBe(2);
    expect(readAttempts("semantic-layer/shop-db/refunds.yaml")).toBe(1);
  });

  it("resolveSemanticScope builds the index and closure in one phase (≤1 read/parse per path)", async () => {
    const names = ["t000", "t001", "t002"];
    await writeFileAt(
      "semantic-layer/shop-db/_schema/public.yaml",
      `tables:\n${names.map((name) => `  ${name}:\n    table: public.${name}\n`).join("")}`
    );
    await writeFileAt("semantic-layer/shop-db/t000.yaml", "name: t000\ntable: public.t000\n");
    await writeFileAt(
      "semantic-layer/shop-db/t001.yaml",
      "name: t001\ntable: public.t001\njoins:\n  - to: t000\n    on: t001.id = t000.id\n"
    );
    await writeFileAt(
      "semantic-layer/shop-db/t002.yaml",
      "name: t002\ntable: public.t002\njoins:\n  - to: t000\n    on: t002.id = t000.id\n"
    );

    phaseCounters.reset();
    const { scope } = await resolveSemanticScope(projectRoot, {
      actor: "tester",
      instanceId: "inst_sc02",
      refs: [
        { connectionId: "shop-db", schema: "public", table: "t001" },
        { connectionId: "shop-db", schema: "public", table: "t002" }
      ]
    });

    expect(scope.refs.map(formatSemanticIdentity)).toEqual(["shop-db/public/t001", "shop-db/public/t002"]);
    expect(scope.dependencies.map(formatSemanticIdentity)).toEqual(["shop-db/public/t000"]);
    // The shared Manifest and every overlay entered the YAML phase exactly
    // once — the per-target digest reads are raw bytes and stay out of this.
    expect(readAttempts("semantic-layer/shop-db/_schema/public.yaml")).toBe(1);
    expect(readAttempts("semantic-layer/shop-db/t000.yaml")).toBe(1);
    expect(readAttempts("semantic-layer/shop-db/t001.yaml")).toBe(1);
    expect(readAttempts("semantic-layer/shop-db/t002.yaml")).toBe(1);
    // Scope resolution also loads ktx.yaml through the shared document parser.
    // Four semantic files plus that project config are each parsed once.
    expect(phaseCounters.parseAttempts).toBe(5);
  });
});

describe("identity helpers", () => {
  it("sorts and de-duplicates identities", () => {
    const sorted = sortUniqueSemanticIdentities([
      { connectionId: "b", schema: "s", table: "t" },
      { connectionId: "a", schema: "s", table: "t" },
      { connectionId: "b", schema: "s", table: "t" }
    ]);
    expect(sorted.map(formatSemanticIdentity)).toEqual(["a/s/t", "b/s/t"]);
  });
});

describe("D6 shared limits", () => {
  it("exposes the decided capacity values", () => {
    expect(SEMANTIC_BATCH_LIMITS.maxYamlEntries).toBe(200);
    expect(SEMANTIC_BATCH_LIMITS.maxSingleYamlBytes).toBe(8 * 1024 * 1024);
    expect(SEMANTIC_BATCH_LIMITS.maxMetadataBytes).toBe(256 * 1024);
    expect(SEMANTIC_BATCH_LIMITS.maxUnpackedBytes).toBe(16 * 1024 * 1024);
    expect(SEMANTIC_BATCH_LIMITS.maxZipBytes).toBe(20 * 1024 * 1024);
    expect(SEMANTIC_BATCH_LIMITS.maxHttpBodyBytes).toBe(32 * 1024 * 1024);
    expect(SEMANTIC_BATCH_LIMITS.checkConcurrency).toBe(4);
    expect(SEMANTIC_BATCH_LIMITS.perTableTimeoutMs).toBe(30_000);
    expect(SEMANTIC_BATCH_LIMITS.taskTimeoutMs).toBe(10 * 60_000);
    expect(SEMANTIC_BATCH_LIMITS.scopeTtlMs).toBe(30 * 60_000);
    expect(SEMANTIC_BATCH_LIMITS.exportBaselineTtlMs).toBe(7 * 24 * 60 * 60_000);
  });

  it("refuses over-limit input instead of truncating", () => {
    expect(() => assertYamlEntryLimit(200)).not.toThrow();
    expect(() => assertYamlEntryLimit(201)).toThrowError(SemanticLimitError);
    expect(() => assertSingleYamlLimit(8 * 1024 * 1024, "a.yaml")).not.toThrow();
    expect(() => assertSingleYamlLimit(8 * 1024 * 1024 + 1, "a.yaml")).toThrowError(
      /单文件上限/
    );
    expect(() => assertUnpackedLimit(16 * 1024 * 1024 + 1)).toThrowError(/解压内容总计/);
    expect(() => assertZipLimit(20 * 1024 * 1024 + 1)).toThrowError(/包大小/);
    expect(() => assertDependencyLimit(201)).toThrowError(/只读依赖/);
    expect(() => assertSelectedTableLimit(201)).toThrowError(/超过上限/);
  });

  it("self-checks a package against the import rules", () => {
    expect(() =>
      assertPackageWithinImportLimits({
        yamlEntryCount: 200,
        metadataBytes: 1024,
        unpackedBytes: 2048,
        zipBytes: 4096
      })
    ).not.toThrow();
    expect(() =>
      assertPackageWithinImportLimits({
        yamlEntryCount: 201,
        metadataBytes: 1024,
        unpackedBytes: 2048
      })
    ).toThrowError(SemanticLimitError);
  });
});
