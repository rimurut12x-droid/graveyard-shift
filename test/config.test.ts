import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportEnv, loadConfig } from "../src/config.js";

function root() {
  const dir = mkdtempSync(join(tmpdir(), "gs-cfg-"));
  writeFileSync(
    join(dir, "targets.json"),
    JSON.stringify({
      sonarOrg: "acme",
      targets: [{ repo: "kintsugi", sonarProjectKey: "acme_kintsugi", deployKey: "kintsugi_deploy", maxIssues: 20 }]
    })
  );
  writeFileSync(join(dir, ".env.local"), "# comment\nOPENROUTER_API_KEY=sk-or-abc\nSONAR_TOKEN=\"sqp_xyz\"\n");
  return dir;
}

describe("config", () => {
  it("loadConfig reads targets and env, default model", () => {
    const dir = root();
    const cfg = loadConfig(dir, {});
    expect(cfg.model).toBe("openrouter:deepseek/deepseek-v4-flash");
    expect(cfg.sonarOrg).toBe("acme");
    expect(cfg.targets[0].repo).toBe("kintsugi");
    expect(cfg.secrets).toEqual(["sk-or-abc", "sqp_xyz"]);
    expect(cfg.stateDir).toBe(join(dir, "state"));
    expect(cfg.workDir).toBe(join(dir, "work"));
  });

  it("GS_MODEL overrides the model and process env wins over the file", () => {
    const cfg = loadConfig(root(), { GS_MODEL: "openrouter:x/y", SONAR_TOKEN: "sqp_env" });
    expect(cfg.model).toBe("openrouter:x/y");
    expect(cfg.env.SONAR_TOKEN).toBe("sqp_env");
  });

  it("the SonarQube and GitHub tokens never reach child processes", () => {
    const target: NodeJS.ProcessEnv = { GITHUB_TOKEN: "inherited", PATH: "/bin" };
    exportEnv({ GITHUB_TOKEN: "g", SONAR_TOKEN: "s", OPENROUTER_API_KEY: "k", PATH: "/other" }, target);
    expect(target).toEqual({ OPENROUTER_API_KEY: "k", PATH: "/bin" });
  });
});
