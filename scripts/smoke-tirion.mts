import { loadConfig } from "/Users/rico/BOT TRADE/nightshift/graveyard-shift/src/config.ts";
import { runTirion } from "/Users/rico/BOT TRADE/nightshift/graveyard-shift/src/tirion.ts";
const cfg = loadConfig("/Users/rico/BOT TRADE/nightshift/graveyard-shift");
const env = { ...process.env, OPENROUTER_API_KEY: cfg.env.OPENROUTER_API_KEY, TIRION_SETTINGS_PATH: "/Users/rico/BOT TRADE/nightshift/graveyard-shift/tirion.settings.toml", TIRION_BUILD_PROVIDER_PROFILE: "openrouter", TIRION_BUILD_BASE_MODEL: "deepseek/deepseek-v4-flash" };
const r = await runTirion({ dir: "/tmp/gs-smoke", prompt: "Reply with the single word OK. Do not change any file.", timeoutS: 120, bin: "/Users/rico/.local/bin/tirion", env });
console.log(JSON.stringify({ outcome: r.outcome, exit: r.exitCode, text: r.finalText.slice(0, 200), ms: r.ms, err: r.stderrTail.split("\n").slice(-8).join("\n").replace(/sk-or-[A-Za-z0-9-]+/g, "[redacted]") }, null, 1));
