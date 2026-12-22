// Runs a shift with fake deps in its own process so the test can SIGKILL it mid-issue.
import { runShift, planShift } from "../../src/shift.js";
import { fakeDeps } from "./fake-deps.js";

const [root, n, hangOn] = process.argv.slice(2);
const cfg = {
  root,
  model: "stub",
  sonarOrg: "o",
  targets: [{ repo: "r", sonarProjectKey: "p", deployKey: "", maxIssues: 50 }],
  stateDir: `${root}/state`,
  workDir: `${root}/work`,
  env: {},
  secrets: []
};
const deps = fakeDeps({ n: Number(n), hangOn, markDir: `${root}/marks` });
await planShift(cfg, deps, "S1");
await runShift(cfg, deps, "S1", {});
