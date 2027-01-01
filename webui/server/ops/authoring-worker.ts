/**
 * REQ-0375 — 作者执行 worker 线程入口。
 *
 * 由 authoring-pool.ts 以 `--import <tsx loader>` 启动（开发 tsx、vitest、真实镜像一致）。
 * 只加载随服务交付的确定性 TypeScript 执行器（默认 ./authoring-engine.ts）；不访问网络、
 * 不执行外部命令、不读宿主家目录或客户 Skill 目录。临时目录由父进程创建并指定并行清理，
 * 本线程只在该独占目录内设置 TMPDIR/TMP/TEMP。
 *
 * 消息协议（父 → 子）：
 *   { id: number, input: AuthorInput, tmpDir?: string }
 * 子 → 父：
 *   { type: "ready" } | { type: "fatal", error: { code } }
 *   { id, ok: true, result } | { id, ok: false, error: { code } }
 * 错误只回传稳定码，不回传可能携带材料/正文的异常消息。
 */

import { parentPort, workerData } from "node:worker_threads";
import { register } from "tsx/esm/api";

// Node 22 native type stripping does not resolve relative .js imports to TS in workers.
register();

interface AuthorEngineModule {
  executeAuthoring(input: unknown): unknown;
}

interface WorkerJobMessage {
  id?: unknown;
  input?: unknown;
  tmpDir?: unknown;
  type?: unknown;
}

const port = parentPort;
const engineOverride =
  (workerData as { engineModule?: string | null } | null | undefined)?.engineModule ?? null;

const UNAVAILABLE = "ops_authoring_unavailable";

async function loadEngine(): Promise<AuthorEngineModule> {
  if (typeof engineOverride === "string" && engineOverride.length > 0) {
    return (await import(engineOverride)) as AuthorEngineModule;
  }
  const sourceEntry = new URL("./authoring-engine.ts", import.meta.url).href;
  try {
    return (await import(sourceEntry)) as AuthorEngineModule;
  } catch (firstError) {
    // Future compiled layouts may only ship the JS form of the same module.
    try {
      return (await import("./authoring-engine.js")) as AuthorEngineModule;
    } catch {
      throw firstError;
    }
  }
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0 && code.length <= 128) return code;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && /^ops_[a-z0-9_]+$/.test(message)) return message;
  }
  return UNAVAILABLE;
}

function restoreEnv(previous: { TMPDIR?: string; TMP?: string; TEMP?: string }): void {
  for (const key of ["TMPDIR", "TMP", "TEMP"] as const) {
    const value = previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function handleJob(message: WorkerJobMessage, engine: AuthorEngineModule | null): Promise<void> {
  if (message.type === "cancel") return;
  if (typeof message.id !== "number") return;
  const id = message.id;
  if (!engine) {
    port?.postMessage({ id, ok: false, error: { code: UNAVAILABLE } });
    return;
  }
  const tmpDir =
    typeof message.tmpDir === "string" && message.tmpDir.length > 0 ? message.tmpDir : null;
  const previous = tmpDir
    ? { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
    : null;
  if (tmpDir) {
    process.env.TMPDIR = tmpDir;
    process.env.TMP = tmpDir;
    process.env.TEMP = tmpDir;
  }
  try {
    if (!engineOverride) {
      const { assertAuthorManifest } = await import("./authoring-artifact.js");
      await assertAuthorManifest();
    }
    const result = await Promise.resolve(engine.executeAuthoring(message.input));
    try {
      port?.postMessage({ id, ok: true, result });
    } catch {
      port?.postMessage({ id, ok: false, error: { code: UNAVAILABLE } });
    }
  } catch (error) {
    port?.postMessage({ id, ok: false, error: { code: errorCode(error) } });
  } finally {
    if (previous) restoreEnv(previous);
  }
}

if (port) {
  const engineReady: Promise<AuthorEngineModule | null> = loadEngine().then(
    (engine) => {
      port.postMessage({ type: "ready" });
      return engine;
    },
    () => {
      port.postMessage({ type: "fatal", error: { code: UNAVAILABLE } });
      return null;
    }
  );
  let sequential: Promise<void> = Promise.resolve();
  port.on("message", (rawMessage: unknown) => {
    const message = (rawMessage && typeof rawMessage === "object" ? rawMessage : {}) as WorkerJobMessage;
    sequential = sequential
      .then(() => engineReady)
      .then((engine) => handleJob(message, engine));
  });
}
