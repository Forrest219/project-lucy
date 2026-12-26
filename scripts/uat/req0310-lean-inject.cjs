// Loaded only in the disposable RS-05 container. Never load into an operator stack.
const { isMainThread } = require("node:worker_threads");
const { existsSync, unlinkSync } = require("node:fs");
if (isMainThread && process.env.LUCY_WEBUI_PARENT_SUPERVISED === "1"
  && process.env.RS_LEAN_ARM && process.argv[1]?.endsWith("/server/index.ts")) {
  if (process.env.RS_LEAN_ARM === "deadline" && process.env.LUCY_WEBUI_PROCESS_GENERATION === "1"
      && !existsSync("/data/lucy/.ktx-ui/rs-deadline-used")) {
    require("node:fs").writeFileSync("/data/lucy/.ktx-ui/rs-deadline-used", "1", { flag: "wx" });
    process.kill(process.pid, "SIGSTOP");
  }
  for (const origin of ["uncaughtException", "unhandledRejection"]) {
    const trigger = "/tmp/rs-lean-" + origin;
    setInterval(() => {
      if (!existsSync(trigger)) return;
      unlinkSync(trigger);
      const error = new Error("rs-lean-sentinel");
      if (origin === "unhandledRejection") void Promise.reject(error);
      else throw error;
    }, 200).unref();
  }
}
