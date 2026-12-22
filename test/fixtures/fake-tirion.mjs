#!/usr/bin/env node
// Stand-in for the Tirion CLI in tests. Behaviour comes from FAKE_TIRION_MODE.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const val = (flag) => args[args.indexOf(flag) + 1];
const prompt = val("--prompt") ?? "";
const dir = val("--cd") ?? process.cwd();
const mode = process.env.FAKE_TIRION_MODE ?? "edit";
const counter = join(dir, ".fake-tirion-count");
const n = existsSync(counter) ? Number(readFileSync(counter, "utf8")) + 1 : 1;
writeFileSync(counter, String(n));

const done = (text) => {
  process.stdout.write(JSON.stringify({ final_text: text, outcome: "completed", session_id: `s${n}`, usage: { cost_usd: 0.01 } }));
  process.exit(0);
};
if (mode === "fail") process.exit(1);
if (mode === "lost-once" && n === 1) process.exit(75);
if (mode === "echo-secret") process.stderr.write(`key ${process.env.OPENROUTER_API_KEY}\n`);
if (mode === "hang") setInterval(() => {}, 1000);
else {
  const file = /File: (\S+)/.exec(prompt)?.[1];
  if (file) appendFileSync(join(dir, file), "// fixed\n");
  done(`fixed ${file}`);
}
