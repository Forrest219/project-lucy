import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { findAdminByUid, loadAdminsConfig } from "../../../auth/admins-store.js";
import { digest, parseWire } from "../managed-batch.js";
import type { StagedBatchRecord } from "../staging.js";
import type { SourceGrant, ViewScope } from "./row-scope.js";
import type { Binding, ManagedRuntime } from "./switch.js";

type Target = {
  scope?: ViewScope[];
  org: string;
  product: string;
  generation: number;
  views: string[];
  fingerprint: string;
};
type Product = {
  // Dedicated, installation-owned channel shared only with this product's supervisors.
  directory: string;
  sourceGrants?: (batch: StagedBatchRecord) => Promise<SourceGrant[]>;
  approvalRoles: (uid: string) => Promise<string[]>;
  probe: (batch: StagedBatchRecord, binding: Binding) => Promise<{
    authorizedRead: boolean;
    unauthorizedDenied: boolean;
    outsideScopeDenied?: boolean;
  }>;
};

function check(condition: unknown): asserts condition {
  if (!condition) throw Error("managed_runtime_unavailable");
}

function target(batch: StagedBatchRecord, binding: Binding): Target {
  const m = batch.managedBatch;
  check(m && m.environment === "prod" && m.views.length > 0 &&
    m.receipt_id === binding.receipt && m.request_digest === binding.request &&
    binding.batchId === batch.batchId && binding.generation > 0);
  const views = m.views.map(v => v.name);
  return {
    ...(binding.scope ? {scope:binding.scope} : {}),
    org: m.org_id, product: m.product_id, generation: binding.generation, views,
    fingerprint: digest([m.org_id, m.product_id, m.revision_id, m.output_digest, views, binding])
  };
}

async function read(directory: string, name: string) {
  return parseWire(await readFile(join(directory, name+".json"), "utf8")) as Record<string,unknown>;
}

// The selected channel is resolved from trusted registration, never from an HTTP parameter.
// Every request needs two new, correlated observations and a real read/denial pair.
export function managedLiveRuntime(
  ports: Pick<ManagedRuntime, "evidence" | "access" | "preview">,
  resolve: (org: string, product: string) => Product,
  timeoutMs = 30000
): ManagedRuntime {
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 120000);
  const product = (batch: StagedBatchRecord) => {
    const m = batch.managedBatch;
    check(m);
    const p = resolve(m.org_id, m.product_id);
    check(isAbsolute(p.directory));
    return p;
  };
  const observe = async (dir: string, expected: Target, id?: string) => {
    const request = await read(dir, "request");
    const nonce = request.nonce;
    check(typeof nonce === "string" && nonce.length === 36 && (!id || nonce === id));
    check(digest(request) === digest({...expected, nonce}));
    const receipts = await Promise.all(["proxy","execution"].map(async layer => {
      const r = await read(dir, layer);
      check(r.layer === layer && r.nonce === nonce && r.ready === true &&
        r.fingerprint === expected.fingerprint && r.generation === expected.generation &&
        r.org === expected.org && r.product === expected.product &&
        digest(r.views) === digest(expected.views));
      if (layer === "proxy" && expected.scope) check(r.scopeDigest === digest(expected.scope));
      return r.generation;
    }));
    check((await read(dir, "request")).nonce === nonce);
    return {proxyGeneration: receipts[0], executionGeneration: receipts[1]};
  };
  return {
    ...ports,
    async approval(uid, batch) {
      const admin = findAdminByUid(await loadAdminsConfig({fresh: true}), uid);
      check(admin?.enabled && admin.account_uid === uid);
      const roles = [...new Set(await product(batch).approvalRoles(uid))].sort();
      const grants = await product(batch).sourceGrants?.(batch);
      return {roles, grants, config: digest([uid, admin.role, roles, grants ?? []])};
    },
    async prepare(batch, binding) {
      const p = product(batch);
      const expected = target(batch, binding);
      const nonce = randomUUID();
      const tmp = join(p.directory, nonce+".tmp");
      await writeFile(tmp, JSON.stringify({...expected, nonce}), {flag:"wx", mode:0o640});
      await rename(tmp, join(p.directory,"request.json"));
      const deadline = performance.now()+timeoutMs;
      let generations;
      do {
        try {
          generations = await observe(p.directory, expected, nonce);
          break;
        } catch {
          await wait(75);
        }
      } while(performance.now()<deadline);
      check(generations);
      const proof = await p.probe(batch,binding);
      await observe(p.directory,expected,nonce);
      return {...generations,
        ...(expected.scope ? {scopeDigest:digest(expected.scope), outsideScopeDenied:proof.outsideScopeDenied === true} : {}),
        authorizedRead: proof.authorizedRead === true, unauthorizedDenied: proof.unauthorizedDenied === true};
    },
    async current(batch, binding) {
      await observe(product(batch).directory, target(batch,binding));
      return true;
    }
  };
}
