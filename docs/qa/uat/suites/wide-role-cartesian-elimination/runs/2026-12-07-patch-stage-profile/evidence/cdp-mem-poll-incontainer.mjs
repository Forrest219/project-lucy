// 容器内运行：经 9229 inspector 每 150ms 在控制面主线程取 memoryUsage / V8 heap space / RssAnon，持续 DURATION_MS。
const DURATION_MS = Number(process.env.POLL_MS ?? 45000);
const list = await (await fetch("http://127.0.0.1:9229/json/list")).json();
const ws = new WebSocket(list[0].webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let seq = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const expr = `JSON.stringify((() => {
  const m = process.memoryUsage();
  const v8 = process.getBuiltinModule("v8");
  const st = process.getBuiltinModule("fs").readFileSync("/proc/self/status", "utf8");
  const anon = Number(/RssAnon:\\s+(\\d+)/.exec(st)[1]);
  const sp = Object.fromEntries(v8.getHeapSpaceStatistics().map((x) => [x.space_name, [x.space_size, x.space_used_size]]));
  return { t: Date.now(), rss: m.rss, heapTotal: m.heapTotal, heapUsed: m.heapUsed, external: m.external, ab: m.arrayBuffers, anon: anon * 1024, sp };
})())`;
const end = Date.now() + DURATION_MS;
while (Date.now() < end) {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  if (r.result?.result?.value) console.log(r.result.result.value);
  await new Promise((resolve) => setTimeout(resolve, 150));
}
ws.close();
process.exit(0);
