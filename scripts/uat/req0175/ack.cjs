// One-shot readback fault on a single synthetic fixture after the real file changed.
// Never replace stored bytes. This file is only mounted by the isolated UAT overlay.
const fs = require("node:fs/promises");
const control = "/tmp/wiki-uat-ack";
if (process.env.LUCY_WEBUI_TEST_PROFILE === "1" && process.env.LUCY_UAT_WIKI_ACK === "1") {
  const { readFile } = fs;
  fs.readFile = async function (name, ...args) {
    const result = await readFile(name, ...args);
    if (/^\/data\/lucy\/config\/wiki\/finance\/req0175-r[a-z0-9]+-failure\/ack\.md$/.test(String(name)) &&
        String(result).includes("ack-write-r") && new Error().stack?.includes("readWikiBytes") &&
        await fs.unlink(control).then(() => true, () => false)) {
      throw Error("isolated_0175_readback_failure");
    }
    return result;
  };
  require("node:module").syncBuiltinESMExports();
}
