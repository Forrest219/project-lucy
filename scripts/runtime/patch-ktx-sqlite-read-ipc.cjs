// REQ-0316 / Kaelio/ktx#393. Remove once the bundled connector drains IPC on clean exit.
const fs = require("node:fs");
const path = require("node:path");

const dist = process.env.KTX_DIST_ROOT || "/usr/local/lib/node_modules/@kaelio/ktx/dist";
const pkg = JSON.parse(fs.readFileSync(path.join(dist, "../package.json"), "utf8"));
if (pkg.name !== "@kaelio/ktx" || pkg.version !== "0.16.0") {
  throw new Error("SQLite IPC patch supports only @kaelio/ktx 0.16.0");
}

const file = path.join(dist, "connectors/sqlite/connector.js");
const source = fs.readFileSync(file, "utf8");
const marker = "lucy-sqlite-read-ipc";
const exit = "child.on('exit', (code, processSignal) => {";
const failure = 'settle(() => rejectPromise(new Error(`SQLite read process exited before returning a result (code ${code}, signal ${processSignal}).`)));';
const original = `${exit}
                if (!settled) {
                    ${failure}
                }
            });`;
const replacement = `${exit}
                if (settled) return;
                // ${marker}: a successful exit can precede delivery of the IPC message.
                const missingResult = () => ${failure}
                if (code === 0 && processSignal === null) child.once('close', missingResult);
                else missingResult();
            });`;

const count = text => source.split(text).length - 1;
if (count(exit) !== 1 || count(failure) !== 1) {
  throw new Error("SQLite IPC patch requires exactly one exit handler and missing-result rejection");
}
if (count(marker) === 0 && count(original) === 1) {
  fs.writeFileSync(file, source.replace(original, () => replacement));
} else if (count(marker) !== 1 || count(replacement) !== 1) {
  throw new Error("Unexpected SQLite IPC handler or incomplete patch");
}
