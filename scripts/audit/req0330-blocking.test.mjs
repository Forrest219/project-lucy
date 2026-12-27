import assert from "node:assert/strict";
import test from "node:test";
import { inventory } from "./req0330-blocking.mjs";

const scan = files => inventory(Object.keys(files), path => files[path]);

test("walk named functions and aliased ESM imports, even in cycles, excluding comments and specs", () => {
  const report = scan({
    "webui/server/index.ts": `
      import { buildSemanticModelIndex as inspect } from "./model.js";
      const route = "/api/a";
      // app.get("/api/no", inspect);
      app.get<{Querystring: unknown}>(route, async () => inspect());
      app.get(expression(), () => Promise.all([]));
      app.addHook("onSend", () => JSON.stringify({}));
    `,
    "webui/server/model.ts": `
      import { parseDocument as parse } from "yaml";
      export function buildSemanticModelIndex() { recursive(); }
      function recursive() { parse(input); buildSemanticModelIndex(); }
    `,
    "webui/server/method.test.ts": 'app.get("/dummy", fn)',
    "webui/server/__tests__/case.ts": 'app.put("/dummy", fn)'
  });
  assert.deepEqual(report.summary.entries, { route: 2, hook: 1 });
  assert.equal(report.summary.unresolved, 1);
  assert.equal(report.entries[0].path, "/api/a");
  assert.deepEqual(report.entries[0].witnesses.yaml.chain, ["buildSemanticModelIndex", "recursive"]);
  assert.deepEqual(report.entries[0].shared.buildSemanticModelIndex, ["buildSemanticModelIndex"]);
  assert.deepEqual(report.entries[1].witnesses, {});
  assert.equal(report.entries[2].witnesses.json.at, "webui/server/index.ts:7");
});

test("attribute a worker launch and its internal synchronous operations to separate contexts", () => {
  const report = scan({
    "webui/server/a.ts": `
      import { createServer } from "node:http";
      import { Worker } from "node:worker_threads";
      createServer(() => new Worker("worker.mjs"));
      app.get("/api/other", () => db.prepare('SELECT ...').all());
    `,
    "webui/server/worker.mjs": 'import { readFileSync } from "node:fs"; readFileSync(file);'
  });
  assert.equal(report.summary.entries.listener, 1);
  assert.deepEqual(Object.keys(report.entries[0].witnesses), ["isolation"]);
  assert.equal(report.summary.sites.nativeSync, 1);
  assert.ok(report.entries[1].witnesses.allCandidate);
  assert.ok(report.entries[1].witnesses.sqlPrepareCandidate);
  assert.equal(report.summary.routeSignals.isolation, undefined);
});

test("distinguish route declarations, literal API references, and redirect infrastructure", () => {
  const report = scan({
    "webui/src/app/App.tsx": `
      const DetailRoute = lazyRoute(() => import("../pages/Detail"), "Detail");
      const routes = <Routes>
        <Route path="/detail" element={<Detail />} />
        <Route path="/go" element={<Navigate to="/detail"/>} />
      </Routes>;`,
    "webui/src/pages/Detail.tsx": 'const data = apiGet(\x60/api/detail/${id}?q=sample\x60)'
  });
  assert.equal(report.summary.pages, 2);
  assert.equal(report.summary.pageModules, 1);
  assert.deepEqual(report.pages[0].directApiLines, ["webui/src/pages/Detail.tsx:1"]);
  assert.equal(report.pages[1].component, "Navigate");
  assert.equal(report.apiRefs[0].path, "/api/detail/:dynamic");
});

test("syntax errors fail extraction instead of silently shrinking the inventory", () => {
  assert.throws(() => scan({ "webui/server/broken.ts": "app.get(" }), /Cannot inventory syntax/);
});
