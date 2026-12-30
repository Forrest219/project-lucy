import { recheckAfterRestart } from "../semantic-execution-proof.js";
const root = process.env.KTX_PROJECT_ROOT;
if (!root) throw new Error("missing_project");
await recheckAfterRestart(root);
