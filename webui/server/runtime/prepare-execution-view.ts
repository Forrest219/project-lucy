import { startExecutionView } from "../semantic-execution-root.js";
const root = process.env.KTX_PROJECT_ROOT;
if (!root) throw new Error("missing_project");
const dir = await startExecutionView(root, process.argv[2] || "boot");
process.stdout.write(dir);
