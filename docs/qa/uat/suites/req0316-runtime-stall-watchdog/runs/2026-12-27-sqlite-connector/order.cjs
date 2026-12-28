// Test-only preload for an isolated KTX process. Leave the first (guard) query alone.
// Delay delivery, never synthesize a result or change the child process.
const fs = require('node:fs');
const cp = require('node:child_process');
const { isMainThread } = require('node:worker_threads');
if (isMainThread && process.argv[1]?.includes('ktx') && !process.argv[1].includes('read-query-child')) {
  const fork = cp.fork;
  let index = 0;
  cp.fork = function (file, ...args) {
    const child = fork.call(this, file, ...args);
    if (!String(file).includes('read-query-child') || !fs.existsSync('/tmp/diagstart')) return child;
    const ordinal = ++index;
    const reorder = ordinal % 8 === 2;
    const note = (event, code) => fs.appendFileSync('/tmp/diag-order.ndjson', JSON.stringify({
      at: Date.now(), pid: process.pid, child: child.pid, ordinal, reorder, event, code
    }) + '\n');
    note('fork');
    const emit = child.emit;
    let pending, exited = false;
    child.emit = function (event, ...values) {
      if (event === 'message' && reorder && !exited && !pending) {
        pending = values;
        note('held');
        return true;
      }
      if (['message', 'exit', 'close'].includes(event)) note(event, event === 'exit' ? values[0] : undefined);
      const delivered = emit.call(this, event, ...values);
      if (event === 'exit') {
        exited = true;
        if (pending) {
          note('message');
          emit.call(this, 'message', ...pending);
          pending = undefined;
        }
      }
      return delivered;
    };
    return child;
  };
  require('node:module').syncBuiltinESMExports();
}
