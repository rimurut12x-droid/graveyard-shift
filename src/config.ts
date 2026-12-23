import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Target = { repo: string; sonarProjectKey: string; deployKey: string; maxIssues: number };
export type Config = {
  root: string;
  model: string;
  sonarOrg: string;
  targets: Target[];
  stateDir: string;
  workDir: string;
  env: Record<string, string>;
  secrets: string[];
};

export const DEFAULT_MODEL = "openrouter:deepseek/deepseek-v4-flash";
const SECRET_KEYS = ["OPENROUTER_API_KEY", "SONAR_TOKEN", "TIRION_VORTEX_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", "GITHUB_TOKEN"] as const;

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadConfig(root: string, processEnv: NodeJS.ProcessEnv = process.env): Config {
  const envFile = join(root, ".env.local");
  const fileEnv = existsSync(envFile) ? parseEnvFile(readFileSync(envFile, "utf8")) : {};
  const env: Record<string, string> = { ...fileEnv };
  for (const [k, v] of Object.entries(processEnv)) if (v !== undefined) env[k] = v;
  const targetsFile = JSON.parse(readFileSync(join(root, "targets.json"), "utf8")) as {
    sonarOrg: string;
    targets: Target[];
  };
  return {
    root,
    model: env.GS_MODEL ?? DEFAULT_MODEL,
    sonarOrg: targetsFile.sonarOrg,
    targets: targetsFile.targets,
    stateDir: join(root, "state"),
    workDir: join(root, "work"),
    env,
    secrets: SECRET_KEYS.map((k) => env[k]).filter((v): v is string => typeof v === "string" && v.length > 0)
  };
}

/** Tokens only the shift itself uses. Tirion, npm scripts and other children must not see them. */
const SHIFT_ONLY = ["SONAR_TOKEN", "GITHUB_TOKEN"];

/** Copies settings into the process environment that children inherit, without the shift-only tokens. */
export function exportEnv(env: Record<string, string>, target: NodeJS.ProcessEnv = process.env): void {
  for (const [k, v] of Object.entries(env)) if (target[k] === undefined) target[k] = v;
  for (const k of SHIFT_ONLY) delete target[k];
}
