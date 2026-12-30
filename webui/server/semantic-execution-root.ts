/** REQ-0363. Only the daemon supervisor creates execution views. A consumer
 * verifies the *actual* tree independently, including unexpected members. */
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile, readdir, lstat, rename, symlink, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { readCommittedExecutionInput } from "./publish-authority.js";

export type CommittedInput = Extract<
  Awaited<ReturnType<typeof readCommittedExecutionInput>>,
  { state: "committed" }
>;
export const managedExecution = () => process.env.LUCY_EXECUTION_VIEWS === "1";
export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const statePath = (root: string, name: string) => path.join(root, ".ktx-ui", name);
export async function regular(file: string) {
  if (!(await lstat(file)).isFile()) throw new Error("execution_input_invalid");
  return readFile(file);
}
export async function atomicState(root: string, name: string, value: unknown) {
  const file = statePath(root, name);
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
  await rename(tmp, file);
}
export async function readTree(root: string, start = "semantic-layer"): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function walk(rel: string) {
    const dir = path.join(root, rel);
    if (!(await lstat(dir)).isDirectory()) throw new Error("execution_directory_invalid");
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = rel + "/" + entry.name;
      if (entry.isDirectory()) await walk(file);
      else files.set(file, await regular(path.join(root, file)));
    }
  }
  await walk(start);
  return files;
}
export function semanticFiles(input: CommittedInput) {
  return Object.entries(input.baseline.files).filter(
    ([key, hash]) => key.startsWith("semantic-layer/") && hash !== null
  );
}
export function treeHash(files: Map<string, Buffer>) {
  return digest(JSON.stringify([...files.keys()].sort().map((k) => [k, digest(files.get(k)!)])));
}
export function expectedHash(input: CommittedInput) {
  return digest(JSON.stringify(semanticFiles(input).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
}
const receipt = "execution-view.json";
export type ExecutionView = {
  boot: string;
  request: string;
  config: string;
  tree: string;
  generation: number;
  version: string;
  release: string;
  manifest: string;
};
export async function readView(root: string): Promise<ExecutionView> {
  const v = JSON.parse((await regular(statePath(root, receipt))).toString());
  if (
    !v ||
    typeof v.boot !== "string" ||
    !/^[0-9a-f-]{36}$/.test(v.boot) ||
    !/^[a-f0-9]{64}$/.test(v.tree) ||
    v.version !== "0.16.0"
  )
    throw new Error("execution_view_invalid");
  return v;
}
export function viewPath(root: string, view: ExecutionView) {
  return statePath(root, "execution-" + view.boot);
}
export async function verifyExecutionView(root: string, input: CommittedInput, request?: string) {
  const view = await readView(root);
  if (
    view.generation !== input.generation ||
    view.release !== input.baseline.releaseId ||
    view.manifest !== input.attempt.consumedDigest ||
    (request && view.request !== request) ||
    view.tree !== expectedHash(input)
  )
    throw new Error("execution_generation_mismatch");
  return verifyPinnedTree(root, view);
}

// Reconfirmation keeps the original immutable daemon receipt. The new
// publication binds its own generation to that exact receipt in the journal.
// The supervisor remains the sole writer of execution-view.json.
export async function verifyPinnedTree(root: string, view: ExecutionView) {
  const dir = viewPath(root, view);
  if (
    (await realpath(dir)) !== path.join(await realpath(root), ".ktx-ui", path.basename(dir)) ||
    digest(await regular(path.join(dir, "ktx.yaml"))) !== view.config ||
    digest(await regular(path.join(root, "ktx.yaml"))) !== view.config
  )
    throw new Error("execution_config_changed");
  const files = await readTree(dir);
  if (treeHash(files) !== view.tree) throw new Error("execution_tree_changed");
  if (!isDeepStrictEqual(await readView(root), view)) throw new Error("execution_process_changed");
  return { view, files };
}

/** No mutable semantic paths or hard links in a view. Keep the existing state,
 * credential store and non-semantic resources at their original locations. */
export async function prepareExecutionView(root: string, request: string, protectedOnly = false) {
  const boot = randomUUID();
  const dir = statePath(root, "execution-" + boot);
  await mkdir(dir, { mode: 0o700 });
  try {
    const config = await regular(path.join(root, "ktx.yaml"));
    await writeFile(path.join(dir, "ktx.yaml"), config, { mode: 0o400 });
    for (const resource of [".ktx", "wiki", "evals", "skills", "data"]) {
      await symlink(path.join(root, resource), path.join(dir, resource), "dir");
    }
    const { readCommittedExecutionInput } = await import("./publish-authority.js");
    const input = await readCommittedExecutionInput(root);
    const files = new Map<string, Buffer>();
    if (protectedOnly) {
      // Keep the admin recovery path live without exposing unverified bytes.
    } else if (input.state === "committed") {
      const blobs = statePath(root, "publish-workbench/blobs");
      if ((await realpath(blobs)) !== path.join(await realpath(root), ".ktx-ui/publish-workbench/blobs"))
        throw new Error("execution_blobs_invalid");
      for (const [key, hash] of semanticFiles(input)) {
        if (
          !hash ||
          !/^[a-f0-9]{64}$/.test(hash) ||
          key.includes("\\") ||
          key.split("/").some((s) => !s || s === "." || s === "..")
        )
          throw new Error("execution_path_invalid");
        const bytes = await regular(path.join(blobs, hash));
        if (digest(bytes) !== hash) throw new Error("execution_blob_mismatch");
        files.set(key, bytes);
      }
    } else if (input.reason === "baseline_missing") {
      // A fresh installation has no publish record yet. Pin the first seed
      // until the first audited publication; never rescan drafts on restart.
      let seed: string;
      try {
        seed = (await regular(statePath(root, "execution-seed"))).toString();
        if (!/^execution-[a-f0-9-]{36}$/.test(seed)) throw new Error("invalid_seed");
        seed = statePath(root, seed);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        for (const name of ["semantic-execution-stale.json", receipt, "publish-workbench/attempts"]) {
          try {
            await lstat(statePath(root, name));
            throw new Error("execution_baseline_missing");
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
          }
        }
        seed = root;
      }
      for (const [key, bytes] of await readTree(seed)) files.set(key, bytes);
    } else throw new Error(input.reason);
    await mkdir(path.join(dir, "semantic-layer"));
    for (const [key, bytes] of files) {
      const dest = path.join(dir, key);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, bytes, { mode: 0o400, flag: "wx" });
    }
    const tree = treeHash(await readTree(dir));
    if (tree !== treeHash(files)) throw new Error("execution_tree_changed");
    const current = await readCommittedExecutionInput(root);
    if (
      current.state !== input.state ||
      (current.state === "committed" &&
        input.state === "committed" &&
        current.baselineRead.raw !== input.baselineRead.raw)
    )
      throw new Error("execution_baseline_changed");
    if (!protectedOnly && input.state !== "committed") {
      await writeFile(statePath(root, "execution-seed"), path.basename(dir), { flag: "wx" }).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    }
    const view: ExecutionView = {
      boot,
      request,
      config: digest(config),
      tree,
      version: process.env.LUCY_BUNDLED_KTX_VERSION ?? "",
      generation: protectedOnly ? -1 : input.state === "committed" ? input.generation : 0,
      release: input.state === "committed" ? input.baseline.releaseId : "",
      manifest: input.state === "committed" ? input.attempt.consumedDigest : ""
    };
    await atomicState(root, receipt, view);
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function startExecutionView(root: string, request: string) {
  let dir: string;
  try {
    dir = await prepareExecutionView(root, request);
  } catch {
    console.warn("[lucy] committed semantic input unavailable, starting protected for recovery");
    dir = await prepareExecutionView(root, request, true);
  }
  // The single supervisor starts a replacement only after stopping its predecessor.
  // Preserve the immutable seed and one preceding view for in-flight readers.
  const seed = await regular(statePath(root, "execution-seed")).then(
    (b) => b.toString(),
    () => null
  );
  const older = (await readdir(statePath(root, "."))).filter(
    (n) => /^execution-[a-f0-9-]{36}$/.test(n) && n !== path.basename(dir) && n !== seed
  );
  const byTime = await Promise.all(
    older.map(async (n) => ({ name: n, ts: (await lstat(statePath(root, n))).mtimeMs }))
  );
  for (const { name } of byTime.sort((a, b) => b.ts - a.ts).slice(1)) {
    await rm(statePath(root, name), { recursive: true, force: true }).catch(() =>
      console.warn("[lucy] execution cleanup deferred")
    );
  }
  return dir;
}

/** Query code and previews intentionally use different roots. */
export async function servingSemanticDir(root: string, fallback: string) {
  return managedExecution() ? path.join(viewPath(root, await readView(root)), "semantic-layer") : fallback;
}
