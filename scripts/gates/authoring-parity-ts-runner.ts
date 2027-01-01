/**
 * REQ-0375 P1-1 — 内置 TypeScript 作者执行器的对拍入口。
 *
 * 只负责把 `{ inputs: AuthorInput[] }` 通过 stdin 交给 `executeAuthoring` 并回传
 * 原始结果；不写文件、不访问网络、不执行外部命令。由 authoring-parity.mjs 以
 * `node --import webui/node_modules/tsx/dist/loader.mjs` 或 `webui/node_modules/.bin/tsx`
 * 启动。
 */
import { readFileSync } from "node:fs";
import {
  authorRevision,
  executeAuthoring,
  rulesDigest,
  type AuthorInput
} from "../../webui/server/ops/authoring-engine.ts";

try {
  const raw = readFileSync(0, "utf8");
  const payload = JSON.parse(raw) as { inputs?: unknown };
  if (!payload || !Array.isArray(payload.inputs)) {
    throw new Error("stdin 必须是 { inputs: [...] }");
  }
  const results = payload.inputs.map((input) => executeAuthoring(input as AuthorInput));
  process.stdout.write(
    JSON.stringify({
      ok: true,
      revision: authorRevision(),
      rules_digest: rulesDigest(),
      results
    })
  );
} catch (error) {
  process.stdout.write(
    JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    })
  );
  process.exitCode = 1;
}
