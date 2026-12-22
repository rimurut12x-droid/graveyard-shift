import { join } from "node:path";
import { baseline, runChecks } from "./checks.js";
import { loadConfig } from "./config.js";
import { createOmegaCrew } from "./crew.js";
import { changedFiles, commitAll, currentBranch, diffText, findCommit, head, prepareClone, pushBranch, resetClean, restore } from "./git.js";
import { createPrOpener } from "./github.js";
import { planShift, runShift, type ShiftDeps } from "./shift.js";
import { createSonar, waitForAnalysis } from "./sonar.js";
import { runTirion } from "./tirion.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

export function realDeps(root: string): { cfg: ReturnType<typeof loadConfig>; deps: ShiftDeps } {
  const cfg = loadConfig(root);
  const only = arg("only");
  const max = arg("max");
  if (only) cfg.targets = cfg.targets.filter((t) => only.split(",").includes(t.repo));
  if (max) cfg.targets = cfg.targets.map((t) => ({ ...t, maxIssues: Number(max) }));
  for (const [k, v] of Object.entries(cfg.env)) if (process.env[k] === undefined) process.env[k] = v;
  // Public SonarQube Cloud projects can be read without a token; one is used when present.
  const token = cfg.env.SONAR_TOKEN ?? "";
  // Tirion gets the model key it needs but never the SonarQube token (it must not be able to write it into code).
  const tirionEnv: NodeJS.ProcessEnv = { ...process.env };
  delete tirionEnv.SONAR_TOKEN;
  tirionEnv.TIRION_SETTINGS_PATH ??= join(root, "tirion.settings.toml");
  tirionEnv.TIRION_BUILD_PROVIDER_PROFILE ??= "openrouter";
  tirionEnv.TIRION_BUILD_BASE_MODEL ??= cfg.env.GS_TIRION_MODEL ?? "deepseek/deepseek-v4-flash";
  const sonar = createSonar({ token });
  const deps: ShiftDeps = {
    sonar,
    // Projects use SonarQube Cloud Automatic Analysis: a push triggers it, so "scan" means wait for it.
    runScan: ({ projectKey, branch }) => waitForAnalysis(sonar, { projectKey, branch: branch ?? "main", since: Date.now() - 60_000, timeoutMs: Number(cfg.env.GS_ANALYSIS_WAIT_MIN ?? process.env.GS_ANALYSIS_WAIT_MIN ?? 3) * 60_000 }),
    crew: createOmegaCrew({ model: cfg.model }),
    tirion: (o) => runTirion({ ...o, env: tirionEnv }),
    git: { prepareClone, pushBranch, resetClean, restore, head, currentBranch, findCommit, changedFiles, diffText, commitAll },
    checks: runChecks,
    baseline
  };
  // With a GitHub token, each repo gets a pull request: SonarQube Cloud Automatic Analysis analyses PRs, not plain branches.
  if (cfg.env.GITHUB_TOKEN) deps.openPr = createPrOpener({ token: cfg.env.GITHUB_TOKEN, owner: cfg.env.GS_GITHUB_OWNER ?? "rimurut12x-droid" });
  if (process.argv.includes("--no-push")) {
    delete deps.openPr;
    // Dry runs: keep kept commits local, skip the push and the branch analysis wait.
    deps.git = { ...deps.git, pushBranch: async () => {} };
    deps.runScan = async () => ({ ok: false, output: "dry run: not pushed" });
  }
  return { cfg, deps };
}

async function main() {
  const cmd = process.argv[2];
  const root = process.cwd();
  const shiftId = arg("shift") ?? new Date().toISOString().slice(0, 10);
  if (cmd === "plan") {
    const { cfg, deps } = realDeps(root);
    await planShift(cfg, deps, shiftId);
  } else if (cmd === "run") {
    const { cfg, deps } = realDeps(root);
    const hours = arg("hours");
    const until = arg("until") ? Date.parse(arg("until") as string) : hours ? Date.now() + Number(hours) * 3_600_000 : undefined;
    await planShift(cfg, deps, shiftId);
    await runShift(cfg, deps, shiftId, { until, patrolMs: Number(cfg.env.GS_PATROL_MIN ?? process.env.GS_PATROL_MIN ?? 30) * 60_000 });
  } else if (cmd === "report") {
    const { writeReport } = await import("./report.js");
    const out = writeReport(root, shiftId);
    console.log(`report: ${out.join(", ")}`);
  } else {
    console.error("usage: npm run shift -- plan|run|report [--shift <id>] [--hours <n> | --until <ISO>]");
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
