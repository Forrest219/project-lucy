// Input is compose logs --no-color --no-log-prefix --timestamps lucy.
// Emit only numeric timing fields from exact, successful KTX query completion events.
import {createInterface} from "node:readline";
let matched = 0;
for await (const line of createInterface({input:process.stdin})) {
  const start = line.indexOf("{");
  if (start < 0 || !line.includes('"tool.end"')) continue;
  let event;
  try { event = JSON.parse(line.slice(start)); } catch { continue; }
  if (event.msg !== "tool.end" || event.tool !== "sl_query" || event.outcome !== "ok") continue;
  const {time,durationMs} = event;
  if (!Number.isSafeInteger(time) || !Number.isFinite(durationMs) || durationMs < 0) continue;
  process.stdout.write(JSON.stringify({time,durationMs}) + "\n");
  matched++;
}
if (!matched) process.exitCode=1;
