import { runProc, tail } from "./proc.js";
import type { SonarIssue } from "./sonar.js";

export type TirionResult = {
  outcome: "ok" | "failed" | "timeout" | "lost";
  finalText: string;
  sessionId?: string;
  usage?: unknown;
  exitCode: number;
  stderrTail: string;
  ms: number;
};

async function once(opts: { dir: string; prompt: string; timeoutS: number; bin: string; env: NodeJS.ProcessEnv }): Promise<TirionResult> {
  const args = [
    "--prompt",
    opts.prompt,
    "--cd",
    opts.dir,
    "--format",
    "result-json",
    "--prompt-permission-mode",
    "fail-on-ask",
    "--timeout",
    String(opts.timeoutS)
  ];
  // Tirion enforces --timeout itself; the outer guard adds slack for start-up and shutdown.
  const r = await runProc(opts.bin, args, { cwd: opts.dir, env: opts.env, timeoutMs: (opts.timeoutS + 15) * 1000 });
  const exitCode = r.code ?? (r.signal ? 143 : 1);
  let parsed: { final_text?: string; session_id?: string; usage?: unknown } = {};
  try {
    parsed = JSON.parse(r.stdout.trim());
  } catch {
    parsed = { final_text: r.stdout.trim() };
  }
  const outcome: TirionResult["outcome"] =
    r.timedOut || exitCode === 143 || exitCode === 130 ? "timeout" : exitCode === 0 ? "ok" : exitCode === 75 ? "lost" : "failed";
  // Tirion prints the run cost on stderr ("…, $0.001475, session …"); keep it when the JSON has none.
  const cost = /\$(\d+\.\d+), session/.exec(r.stderr)?.[1];
  const usage = parsed.usage ?? (cost ? { cost_usd: Number(cost) } : undefined);
  return {
    outcome,
    finalText: parsed.final_text ?? "",
    sessionId: parsed.session_id,
    usage: usage && typeof usage === "object" && cost && !("cost_usd" in usage) ? { ...usage, cost_usd: Number(cost) } : usage,
    exitCode,
    stderrTail: tail(r.stderr, 30),
    ms: r.ms
  };
}

export async function runTirion(opts: {
  dir: string;
  prompt: string;
  timeoutS: number;
  bin?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<TirionResult> {
  const base = { ...opts, bin: opts.bin ?? process.env.TIRION_BIN ?? "tirion", env: opts.env ?? process.env };
  const first = await once(base);
  if (first.outcome !== "lost") return first;
  return once(base);
}

export function fixPrompt(issue: SonarIssue, brief: string, hint?: string): string {
  return [
    `Fix SonarQube issue ${issue.key} in this repository, and only that issue.`,
    ``,
    `Rule: ${issue.rule} (${issue.severity} ${issue.type})`,
    `Message: ${issue.message}`,
    `File: ${issue.file}`,
    issue.line !== undefined ? `Location: around line ${issue.line} (line numbers may have shifted slightly).` : `Location: file level.`,
    ``,
    `Plan from the triager: ${brief}`,
    ...(hint ? [``, `Note: ${hint}`] : []),
    ``,
    `Rules:`,
    `- Change only ${issue.file}.`,
    `- Do not change behavior. Keep every export, signature and return value the same.`,
    `- Do not edit tests, package.json or lockfiles. Do not add dependencies.`,
    `- Make the smallest change that resolves this one issue, then stop.`
  ].join("\n");
}
