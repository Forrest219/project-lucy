import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { dutyInventory } from "../auth/duty-inventory.js";

it("registers every literal WebUI method + path exactly once", () => {
  const dir = fileURLToPath(new URL("../", import.meta.url));
  const endpoints = new Set<string>();
  for (const file of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    if (file.includes("__tests__") || !file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const source = ts.createSourceFile(file, readFileSync(dir + file, "utf8"), ts.ScriptTarget.Latest, true);
    function collect(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.getText().toUpperCase();
        const first = node.arguments[0];
        if (["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)
          && first && ts.isStringLiteralLike(first) && first.text.startsWith("/api/")) {
          endpoints.add(method + " " + first.text);
        }
      }
      ts.forEachChild(node, collect);
    }
    collect(source);
  }
  expect(Object.values(dutyInventory).flat().sort()).toEqual([...endpoints].sort());
});
