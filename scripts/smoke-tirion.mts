import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { runTirion } from "../src/tirion.js";

const root = process.cwd();
const cfg = loadConfig(root);
const dir = await mkdtemp(join(root, "tirion-smoke-"));
const env = { ...process.env, OPENROUTER_API_KEY: cfg.env.OPENROUTER_API_KEY, TIRION_SETTINGS_PATH: join(root, "tirion.settings.toml"), TIRION_BUILD_PROVIDER_PROFILE: "openrouter", TIRION_BUILD_BASE_MODEL: "deepseek/deepseek-v4-flash" };
try {
  const r = await runTirion({ dir, prompt: "Reply with the single word OK. Do not change any file.", timeoutS: 120, env });
  console.log(JSON.stringify({ outcome: r.outcome, exit: r.exitCode, text: r.finalText.slice(0, 200), ms: r.ms, err: r.stderrTail.split("\n").slice(-8).join("\n").replace(/sk-or-[A-Za-z0-9-]+/g, "[redacted]") }, null, 1));
} finally {
  await rm(dir, { recursive: true, force: true });
}
